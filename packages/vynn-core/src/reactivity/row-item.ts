import { node, notify, track } from "./graph";

export type RowItem<T> = {
  readonly item: T;
  update(next: T): boolean;
};

function isPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;

  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/**
 * Transparent keyed-row object facade. Property reads track both replacement
 * of the row object and dependencies on the underlying value, including
 * nested $store proxy properties.
 */
export function createRowItem<T>(initial: T): RowItem<T> | undefined {
  if (!isPlainObject(initial)) return undefined;

  let current = initial;
  const source = node();
  const target = Object.create(Object.getPrototypeOf(initial)) as object;

  const readCurrent = (): Record<PropertyKey, unknown> => {
    track(source);
    return current;
  };

  const item = new Proxy(target, {
    get(_target, key) {
      return Reflect.get(readCurrent(), key, item);
    },
    set(_target, key, value) {
      const currentValue = current;
      return Reflect.set(currentValue, key, value, currentValue);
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
      return descriptor.configurable ? descriptor : { ...descriptor, configurable: true };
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
    update(next) {
      if (!isPlainObject(next)) return false;
      if (Object.is(current, next)) return true;
      current = next;
      notify(source);
      return true;
    }
  };
}
