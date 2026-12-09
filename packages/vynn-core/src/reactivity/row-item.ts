import { node, notify, track } from "./graph";
import { isPlainStoreValue } from "./store";

export type RowItem<T> = {
  readonly item: T;
  update(next: T): boolean;
};

/**
 * Transparent keyed-row object facade. Property reads track both replacement
 * of the row object and dependencies on the underlying value, including
 * nested $store proxy properties.
 */
export function createRowItem<T>(initial: T): RowItem<T> | undefined {
  if (!isPlainStoreValue(initial)) return undefined;

  let current = initial;
  const source = node();
  const target = Object.create(Object.getPrototypeOf(initial)) as object;

  const readCurrent = (): Record<PropertyKey, unknown> => {
    track(source);
    return current;
  };

  const item = new Proxy(target, {
    get(_target, key) {
      const value = readCurrent();
      // Preserve the underlying object's receiver so store proxy reads retain
      // their native dependency tracking and receiver semantics.
      return Reflect.get(value, key, value);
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
      if (!isPlainStoreValue(next)) return false;
      if (Object.is(current, next)) return true;
      current = next;
      notify(source);
      return true;
    }
  };
}
