export type ServerFunctionCodec<T = unknown> = {
  tag: string;
  test(value: unknown): value is T;
  serialize(value: T): unknown;
  deserialize(value: unknown): T;
};

export type RegisteredServerFunctionCodec = {
  tag: string;
  test(value: unknown): boolean;
  serialize(value: unknown): unknown;
  deserialize(value: unknown): unknown;
};

const codecs = new Map<string, RegisteredServerFunctionCodec>();

export function registerServerFunctionCodec<T>(codec: ServerFunctionCodec<T>): () => void {
  if (
    !codec ||
    typeof codec.tag !== "string" ||
    !/^[a-z][a-z0-9-]*$/.test(codec.tag) ||
    typeof codec.test !== "function" ||
    typeof codec.serialize !== "function" ||
    typeof codec.deserialize !== "function"
  ) {
    throw new TypeError("[Vynn] Invalid server-function codec.");
  }

  if (codecs.has(codec.tag)) {
    throw new Error("[Vynn] A server-function codec is already registered for tag " + codec.tag + ".");
  }

  const registered: RegisteredServerFunctionCodec = {
    tag: codec.tag,
    test: value => codec.test(value),
    serialize: value => {
      if (!codec.test(value)) throw new TypeError("[Vynn] Server-function codec received an unsupported value.");
      return codec.serialize(value);
    },
    deserialize: value => codec.deserialize(value),
  };
  codecs.set(codec.tag, registered);
  return () => { if (codecs.get(codec.tag) === registered) codecs.delete(codec.tag); };
}

export function getServerFunctionCodecs(): ReadonlyMap<string, RegisteredServerFunctionCodec> {
  return codecs;
}
