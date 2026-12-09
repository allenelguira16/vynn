import { createSource, notify, track } from "./graph";

export type RowItem<T> = {
  readonly item: T;
  canUpdate(next: T): boolean;
  update(next: T): boolean;
  updateKnownPlainObject(next: T): void;
};

function isPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Creates a transparent, replaceable object facade for a keyed list row.
 *
 * The facade lets compiled row callbacks read item.name directly. Reads
 * subscribe to the current row source and then continue through the wrapped
 * value, so a $store proxy still tracks its own nested properties.
 */
export function createRowItem<T>(initial: T): RowItem<T> | undefined {
  if (!isPlainObject(initial)) return undefined;

  let current = initial;
  const source = createSource();
  const target = Object.create(Object.getPrototypeOf(initial)) as object;

  const readCurrent = (): Record<PropertyKey, unknown> => {
    track(source);
    return current;
  };

  const item = new Proxy(target, {
    get(_target, key) {
      const value = readCurrent();
      // Preserve the underlying object's receiver. In particular, a $store
      // proxy must observe property reads with itself as receiver, not this
      // outer row facade.
      return Reflect.get(value, key, value);
    },

    set(_target, key, next) {
      const value = current;
      return Reflect.set(value, key, next, value);
    },

    has(_target, key) {
      return Reflect.has(readCurrent(), key);
    },

    ownKeys() {
      return Reflect.ownKeys(readCurrent());
    },

    getOwnPropertyDescriptor(_target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(readCurrent(), key);
      if (!descriptor) return undefined;

      // Keep the proxy target extensible so replacement objects may differ.
      return descriptor.configurable
        ? descriptor
        : { ...descriptor, configurable: true };
    },

    deleteProperty(_target, key) {
      return Reflect.deleteProperty(current, key);
    },

    defineProperty(_target, key, descriptor) {
      if (descriptor.configurable === false) return false;
      return Reflect.defineProperty(current, key, descriptor);
    },

    getPrototypeOf() {
      return Object.getPrototypeOf(readCurrent());
    }
  }) as T;

  return {
    item,

    canUpdate(next) {
      return isPlainObject(next);
    },

    update(next) {
      if (!isPlainObject(next)) return false;
      this.updateKnownPlainObject(next);
      return true;
    },

    updateKnownPlainObject(next) {
      // The keyed-list fast path validates every replacement before calling
      // this method, so avoid repeating Object.getPrototypeOf per row.
      if (Object.is(current, next)) return;
      current = next as T & Record<PropertyKey, unknown>;
      notify(source);
    }
  };
}
