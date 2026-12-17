const ASYNC_VALUE_TAG = "$vynn:async";
const MAX_DEPTH = 100;
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

type EncodedValue = unknown[];

export type SerializedResourceSnapshot =
  | { ok: true; value: unknown }
  | { ok: false };

/** Application codecs must be registered with the same tag on server and client. */
export type ResourceValueCodec<T extends object = object> = {
  /** Stable, lowercase identifier included in the hydration wire format. */
  tag: string;
  /** Return true only for values owned by this codec. */
  test(value: unknown): value is T;
  /** Convert the value to data supported by the resource snapshot serializer. */
  serialize(value: T): unknown;
  /** Reconstruct the registered value from the decoded codec payload. */
  deserialize(value: unknown): T;
};

type RegisteredResourceValueCodec = {
  tag: string;
  test(value: unknown): boolean;
  serialize(value: object): unknown;
  deserialize(value: unknown): object;
};

type EncodeContext = {
  seen: WeakMap<object, number>;
  customInProgress: Set<number>;
  nextID: number;
};

type DecodeContext = {
  values: Map<number, object>;
};

const resourceCodecs = new Map<string, RegisteredResourceValueCodec>();

const typedArrayFactories: Record<string, (buffer: ArrayBuffer) => ArrayBufferView> = {
  Int8Array: buffer => new Int8Array(buffer),
  Uint8Array: buffer => new Uint8Array(buffer),
  Uint8ClampedArray: buffer => new Uint8ClampedArray(buffer),
  Int16Array: buffer => new Int16Array(buffer),
  Uint16Array: buffer => new Uint16Array(buffer),
  Int32Array: buffer => new Int32Array(buffer),
  Uint32Array: buffer => new Uint32Array(buffer),
  Float32Array: buffer => new Float32Array(buffer),
  Float64Array: buffer => new Float64Array(buffer),
  BigInt64Array: buffer => new BigInt64Array(buffer),
  BigUint64Array: buffer => new BigUint64Array(buffer),
};

/**
 * Register an application-defined value codec for SSR resource snapshots.
 * Register the same codec in both server and client startup code.
 */
export function registerResourceCodec<T extends object>(codec: ResourceValueCodec<T>): () => void {
  if (
    !codec ||
    typeof codec.tag !== "string" ||
    !/^[a-z][a-z0-9-]*$/.test(codec.tag) ||
    typeof codec.test !== "function" ||
    typeof codec.serialize !== "function" ||
    typeof codec.deserialize !== "function"
  ) {
    throw new TypeError("[Vynn] Invalid resource value codec.");
  }

  if (resourceCodecs.has(codec.tag)) {
    throw new Error("[Vynn] A resource value codec is already registered for tag " + codec.tag + ".");
  }

  const registered: RegisteredResourceValueCodec = {
    tag: codec.tag,
    test: value => codec.test(value),
    serialize: value => {
      if (!codec.test(value)) {
        throw new TypeError("[Vynn] Resource value codec received an unsupported value.");
      }
      return codec.serialize(value as T);
    },
    deserialize: value => codec.deserialize(value),
  };

  resourceCodecs.set(codec.tag, registered);
  return () => {
    if (resourceCodecs.get(codec.tag) === registered) resourceCodecs.delete(codec.tag);
  };
}

function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const first = bytes[offset]!;
    const hasSecond = offset + 1 < bytes.length;
    const hasThird = offset + 2 < bytes.length;
    const second = hasSecond ? bytes[offset + 1]! : 0;
    const third = hasThird ? bytes[offset + 2]! : 0;
    output += BASE64[first >> 2];
    output += BASE64[((first & 3) << 4) | (second >> 4)];
    output += hasSecond ? BASE64[((second & 15) << 2) | (third >> 6)] : "=";
    output += hasThird ? BASE64[third & 63] : "=";
  }
  return output;
}

function decodeBase64(value: string): ArrayBuffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new TypeError("[Vynn] Invalid base64 resource snapshot value.");
  }

  const output: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of value.replace(/=+$/, "")) {
    const digit = BASE64.indexOf(character);
    if (digit < 0) throw new TypeError("[Vynn] Invalid base64 resource snapshot value.");
    accumulator = (accumulator << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((accumulator >> bits) & 0xff);
    }
  }
  return new Uint8Array(output).buffer;
}

/**
 * JSON's tree format silently duplicates aliases. Only retain the compact JSON
 * representation when every object appears exactly once in the value graph.
 */
function isJsonCompatible(value: unknown, seen: WeakSet<object>): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value) && !Object.is(value, -0);
    case "object":
      break;
    default:
      return false;
  }

  const object = value as object;
  if (seen.has(object)) return false;
  seen.add(object);

  try {
    if (Array.isArray(value)) {
      if (
        Object.getPrototypeOf(value) !== Array.prototype ||
        Object.getOwnPropertySymbols(value).length > 0 ||
        Object.getOwnPropertyDescriptor(value, "toJSON")
      ) return false;

      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor) || !isJsonCompatible(descriptor.value, seen)) {
          return false;
        }
      }
      return true;
    }

    if (
      Object.getPrototypeOf(value) !== Object.prototype ||
      Object.getOwnPropertySymbols(value).length > 0 ||
      Object.getOwnPropertyDescriptor(value, "toJSON")
    ) return false;

    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !isJsonCompatible(descriptor.value, seen)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function isHydrationEnvelope(value: unknown): boolean {
  return Array.isArray(value) &&
    value[0] === ASYNC_VALUE_TAG &&
    (value[1] === "json" || value[1] === "tagged");
}

function encodeValue(value: unknown, context: EncodeContext, depth: number): EncodedValue {
  if (depth > MAX_DEPTH) {
    throw new RangeError("[Vynn] Resource snapshot values exceed the maximum serialization depth.");
  }
  if (value === null) return ["null"];

  switch (typeof value) {
    case "undefined": return ["undefined"];
    case "string": return ["string", value];
    case "boolean": return ["boolean", value];
    case "number":
      if (Number.isNaN(value)) return ["number", "NaN"];
      if (value === Infinity) return ["number", "Infinity"];
      if (value === -Infinity) return ["number", "-Infinity"];
      if (Object.is(value, -0)) return ["number", "-0"];
      return ["number", value];
    case "bigint": return ["bigint", value.toString()];
    case "function":
    case "symbol":
      throw new TypeError("[Vynn] Functions and symbols cannot be stored in a resource snapshot.");
    case "object": break;
    default: throw new TypeError("[Vynn] Unsupported resource snapshot value.");
  }

  const object = value as object;
  const existing = context.seen.get(object);
  if (existing !== undefined) {
    if (context.customInProgress.has(existing)) {
      throw new TypeError("[Vynn] A custom resource codec cannot serialize a direct reference to its own value.");
    }
    return ["ref", existing];
  }

  const id = context.nextID++;
  context.seen.set(object, id);

  if (Array.isArray(value)) {
    if (
      Object.getPrototypeOf(value) !== Array.prototype ||
      Object.getOwnPropertySymbols(value).length > 0 ||
      Object.getOwnPropertyDescriptor(value, "toJSON")
    ) {
      throw new TypeError("[Vynn] Unsupported resource snapshot array.");
    }

    const items: EncodedValue[] = [];
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor) {
        items.push(["hole"]);
      } else if (!("value" in descriptor)) {
        throw new TypeError("[Vynn] Accessor properties cannot be stored in a resource snapshot.");
      } else {
        items.push(encodeValue(descriptor.value, context, depth + 1));
      }
    }
    return ["array", id, items];
  }

  if (value instanceof Date) {
    return ["date", id, Number.isNaN(value.getTime()) ? null : value.toISOString()];
  }
  if (value instanceof URL) return ["url", id, value.href];
  if (value instanceof URLSearchParams) {
    return ["url-search-params", id, Array.from(value.entries())];
  }
  if (value instanceof RegExp) return ["regexp", id, value.source, value.flags, value.lastIndex];

  if (value instanceof Map) {
    const entries: unknown[] = [];
    for (const [key, item] of value.entries()) {
      entries.push([
        encodeValue(key, context, depth + 1),
        encodeValue(item, context, depth + 1),
      ]);
    }
    return ["map", id, entries];
  }
  if (value instanceof Set) {
    return ["set", id, Array.from(value, item => encodeValue(item, context, depth + 1))];
  }
  if (value instanceof Error) {
    const error = value as Error & { cause?: unknown };
    return [
      "error",
      id,
      error.name,
      error.message,
      "cause" in error ? encodeValue(error.cause, context, depth + 1) : null,
    ];
  }
  if (value instanceof ArrayBuffer) {
    return ["array-buffer", id, encodeBase64(new Uint8Array(value))];
  }
  if (ArrayBuffer.isView(value)) {
    if (!(value.buffer instanceof ArrayBuffer)) {
      throw new TypeError("[Vynn] SharedArrayBuffer-backed views are not supported.");
    }
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    if (value instanceof DataView) return ["data-view", id, encodeBase64(bytes)];
    let constructorName = (value as { constructor: { name: string } }).constructor.name;
    if (constructorName === "Buffer") constructorName = "Uint8Array";
    if (!typedArrayFactories[constructorName]) {
      throw new TypeError("[Vynn] Unsupported typed array: " + constructorName + ".");
    }
    return ["typed-array", id, constructorName, encodeBase64(bytes)];
  }

  for (const codec of resourceCodecs.values()) {
    if (codec.test(value)) {
      context.customInProgress.add(id);
      try {
        const serialized = codec.serialize(value);
        return ["custom", id, codec.tag, encodeValue(serialized, context, depth + 1)];
      } finally {
        context.customInProgress.delete(id);
      }
    }
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("[Vynn] Unsupported resource snapshot object. Register a resource codec for custom values.");
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError("[Vynn] Symbol-keyed resource snapshot properties are not supported.");
  }

  const entries: Array<[string, EncodedValue]> = [];
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError("[Vynn] Accessor properties cannot be stored in a resource snapshot.");
    }
    entries.push([key, encodeValue(descriptor.value, context, depth + 1)]);
  }
  return ["object", id, prototype === null, entries];
}

function expectArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError("[Vynn] Invalid serialized resource snapshot " + label + ".");
  }
  return value;
}

function expectID(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new TypeError("[Vynn] Invalid serialized resource snapshot object ID.");
  }
  return value as number;
}

function registerDecodedValue(context: DecodeContext, idValue: unknown, value: object): void {
  const id = expectID(idValue);
  if (context.values.has(id)) {
    throw new TypeError("[Vynn] Duplicate serialized resource snapshot object ID.");
  }
  context.values.set(id, value);
}

function decodeValue(value: unknown, context: DecodeContext, depth: number): unknown {
  if (depth > MAX_DEPTH) {
    throw new RangeError("[Vynn] Resource snapshot values exceed the maximum serialization depth.");
  }
  const tuple = expectArray(value, "value");
  const tag = tuple[0];
  if (typeof tag !== "string") throw new TypeError("[Vynn] Invalid serialized resource snapshot value.");

  switch (tag) {
    case "null": return null;
    case "undefined": return undefined;
    case "string":
      if (typeof tuple[1] !== "string") throw new TypeError("[Vynn] Invalid serialized string.");
      return tuple[1];
    case "boolean":
      if (typeof tuple[1] !== "boolean") throw new TypeError("[Vynn] Invalid serialized boolean.");
      return tuple[1];
    case "number":
      if (tuple[1] === "NaN") return NaN;
      if (tuple[1] === "Infinity") return Infinity;
      if (tuple[1] === "-Infinity") return -Infinity;
      if (tuple[1] === "-0") return -0;
      if (typeof tuple[1] !== "number") throw new TypeError("[Vynn] Invalid serialized number.");
      return tuple[1];
    case "bigint":
      if (typeof tuple[1] !== "string" || !/^-?\d+$/.test(tuple[1])) {
        throw new TypeError("[Vynn] Invalid serialized bigint.");
      }
      return BigInt(tuple[1]);
    case "ref": {
      const id = expectID(tuple[1]);
      const result = context.values.get(id);
      if (!result) {
        throw new TypeError("[Vynn] Invalid forward or unknown resource snapshot reference.");
      }
      return result;
    }
    case "array": {
      const result: unknown[] = [];
      registerDecodedValue(context, tuple[1], result);
      const items = expectArray(tuple[2], "array");
      for (const item of items) {
        if (Array.isArray(item) && item.length === 1 && item[0] === "hole") {
          result.length++;
        } else {
          result.push(decodeValue(item, context, depth + 1));
        }
      }
      return result;
    }
    case "object": {
      if (typeof tuple[2] !== "boolean") throw new TypeError("[Vynn] Invalid serialized object prototype.");
      const result = tuple[2] ? Object.create(null) as Record<string, unknown> : {};
      registerDecodedValue(context, tuple[1], result);
      for (const entry of expectArray(tuple[3], "object")) {
        const pair = expectArray(entry, "object entry");
        if (typeof pair[0] !== "string") throw new TypeError("[Vynn] Invalid serialized object key.");
        Object.defineProperty(result, pair[0], {
          value: decodeValue(pair[1], context, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      return result;
    }
    case "date": {
      const result = tuple[2] === null ? new Date(Number.NaN) : new Date(String(tuple[2]));
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "url": {
      const result = new URL(String(tuple[2]));
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "url-search-params": {
      const entries = expectArray(tuple[2], "URLSearchParams");
      const result = new URLSearchParams(entries.map(entry => {
        const pair = expectArray(entry, "URLSearchParams entry");
        if (typeof pair[0] !== "string" || typeof pair[1] !== "string") {
          throw new TypeError("[Vynn] Invalid serialized URLSearchParams entry.");
        }
        return [pair[0], pair[1]];
      }));
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "regexp": {
      if (typeof tuple[2] !== "string" || typeof tuple[3] !== "string") {
        throw new TypeError("[Vynn] Invalid serialized RegExp.");
      }
      const result = new RegExp(tuple[2], tuple[3]);
      result.lastIndex = Number(tuple[4]) || 0;
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "map": {
      const result = new Map<unknown, unknown>();
      registerDecodedValue(context, tuple[1], result);
      for (const entry of expectArray(tuple[2], "Map")) {
        const pair = expectArray(entry, "Map entry");
        if (pair.length !== 2) throw new TypeError("[Vynn] Invalid serialized Map entry.");
        result.set(
          decodeValue(pair[0], context, depth + 1),
          decodeValue(pair[1], context, depth + 1),
        );
      }
      return result;
    }
    case "set": {
      const result = new Set<unknown>();
      registerDecodedValue(context, tuple[1], result);
      for (const item of expectArray(tuple[2], "Set")) {
        result.add(decodeValue(item, context, depth + 1));
      }
      return result;
    }
    case "error": {
      const result = new Error(String(tuple[3]));
      result.name = String(tuple[2] || "Error");
      registerDecodedValue(context, tuple[1], result);
      if (tuple[4] !== null) {
        Object.defineProperty(result, "cause", {
          value: decodeValue(tuple[4], context, depth + 1),
          configurable: true,
        });
      }
      return result;
    }
    case "array-buffer": {
      if (typeof tuple[2] !== "string") throw new TypeError("[Vynn] Invalid serialized ArrayBuffer.");
      const result = decodeBase64(tuple[2]);
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "data-view": {
      if (typeof tuple[2] !== "string") throw new TypeError("[Vynn] Invalid serialized DataView.");
      const result = new DataView(decodeBase64(tuple[2]));
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    case "typed-array": {
      if (typeof tuple[2] !== "string" || typeof tuple[3] !== "string") {
        throw new TypeError("[Vynn] Invalid serialized typed array.");
      }
      const factory = typedArrayFactories[tuple[2]];
      if (!factory) throw new TypeError("[Vynn] Unsupported serialized typed array.");
      const result = factory(decodeBase64(tuple[3]));
      registerDecodedValue(context, tuple[1], result as object);
      return result;
    }
    case "custom": {
      const codecTag = tuple[2];
      if (typeof codecTag !== "string") throw new TypeError("[Vynn] Invalid serialized resource codec tag.");
      const codec = resourceCodecs.get(codecTag);
      if (!codec) {
        throw new TypeError("[Vynn] No resource value codec is registered for tag " + codecTag + ".");
      }
      const serialized = decodeValue(tuple[3], context, depth + 1);
      const result = codec.deserialize(serialized);
      if (result === null || typeof result !== "object") {
        throw new TypeError("[Vynn] Resource value codec did not return an object.");
      }
      registerDecodedValue(context, tuple[1], result);
      return result;
    }
    default:
      throw new TypeError("[Vynn] Unknown serialized resource snapshot tag: " + tag + ".");
  }
}

/** Keep ordinary JSON values intact and tag special values for safe hydration. */
export function serializeResourceSnapshotValue(value: unknown): SerializedResourceSnapshot {
  try {
    if (isJsonCompatible(value, new WeakSet())) {
      return {
        ok: true,
        value: isHydrationEnvelope(value) ? [ASYNC_VALUE_TAG, "json", value] : value,
      };
    }
    return {
      ok: true,
      value: [ASYNC_VALUE_TAG, "tagged", encodeValue(value, {
        seen: new WeakMap(),
        customInProgress: new Set(),
        nextID: 0,
      }, 0)],
    };
  } catch {
    return { ok: false };
  }
}

/** Decode one entry emitted by serializeResourceSnapshotValue(). */
export function deserializeResourceSnapshotValue(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 3 || value[0] !== ASYNC_VALUE_TAG) return value;
  if (value[1] === "json") return value[2];
  if (value[1] === "tagged") {
    return decodeValue(value[2], { values: new Map() }, 0);
  }
  return value;
}
