import { batch, createSource, isTracking, notify, track } from "./graph";

export type StoreValue<T> = T;

export type Store<T> =
  T extends (...args: never[]) => unknown
    ? T
    : T extends object
      ? { [K in keyof T]: Store<T[K]> }
      : T;

const sources = new WeakMap<object, Map<PropertyKey, ReturnType<typeof createSource>>>();
const iterators = new WeakMap<object, ReturnType<typeof createSource>>();
const proxies = new WeakMap<object, object>();

const ARRAY_MUTATORS = new Set<PropertyKey>([
  "copyWithin",
  "fill",
  "pop",
  "push",
  "reverse",
  "shift",
  "sort",
  "splice",
  "unshift"
]);

const arrayMethodCache = new WeakMap<object, Map<PropertyKey, Function>>();

function getPropertySource(target: object, key: PropertyKey) {
  let targetSources = sources.get(target);
  if (!targetSources) {
    targetSources = new Map();
    sources.set(target, targetSources);
  }

  let source = targetSources.get(key);
  if (!source) {
    source = createSource();
    targetSources.set(key, source);
  }

  return source;
}

function getIterationSource(target: object) {
  let source = iterators.get(target);
  if (!source) {
    source = createSource();
    iterators.set(target, source);
  }
  return source;
}

function notifyPropertySource(target: object, key: PropertyKey): void {
  const source = sources.get(target)?.get(key);
  if (source?.observers) notify(source);
}

function notifyIterationSource(target: object): void {
  const source = iterators.get(target);
  if (source?.observers) notify(source);
}

function isWrappable(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

function wrapValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;

  const cached = proxies.get(value);
  if (cached) return cached;

  return isWrappable(value) ? wrap(value) : value;
}

function wrap<T extends object>(target: T): Store<T> {
  const cached = proxies.get(target);
  if (cached) return cached as Store<T>;

  const proxy = new Proxy(target, {
    get(object, key, receiver) {
      if (isTracking()) track(getPropertySource(object, key));
      const value = Reflect.get(object, key, receiver);

      if (Array.isArray(object) && ARRAY_MUTATORS.has(key) && typeof value === "function") {
        let methods = arrayMethodCache.get(object);
        if (!methods) {
          methods = new Map();
          arrayMethodCache.set(object, methods);
        }

        let method = methods.get(key);
        if (!method) {
          method = (...args: unknown[]) => batch(() => Reflect.apply(value, receiver, args));
          methods.set(key, method);
        }

        return method;
      }

      return wrapValue(value);
    },

    set(object, key, value) {
      const existed = Object.prototype.hasOwnProperty.call(object, key);
      const previous = Reflect.get(object, key, object);
      const previousLength = Array.isArray(object) ? object.length : -1;
      const removedIndices = Array.isArray(object) && key === "length" && Number(value) < previousLength
        ? Object.keys(object).filter(
            property => /^(0|[1-9]\d*)$/.test(property) && Number(property) >= Number(value)
          )
        : [];

      const succeeded = Reflect.set(object, key, value, object);
      if (!succeeded || Object.is(previous, value)) return succeeded;

      batch(() => {
        notifyPropertySource(object, key);

        if (!existed || removedIndices.length > 0) {
          notifyIterationSource(object);
        }

        for (const index of removedIndices) {
          notifyPropertySource(object, index);
        }

        if (Array.isArray(object) && object.length !== previousLength) {
          notifyPropertySource(object, "length");
        }
      });

      return true;
    },

    deleteProperty(object, key) {
      const existed = Object.prototype.hasOwnProperty.call(object, key);
      const succeeded = Reflect.deleteProperty(object, key);

      if (succeeded && existed) {
        batch(() => {
          notifyPropertySource(object, key);
          notifyIterationSource(object);
        });
      }

      return succeeded;
    },

    has(object, key) {
      if (isTracking()) track(getPropertySource(object, key));
      return Reflect.has(object, key);
    },

    ownKeys(object) {
      if (isTracking()) track(getIterationSource(object));
      return Reflect.ownKeys(object);
    }
  });

  proxies.set(target, proxy);
  return proxy as Store<T>;
}

export function $store<T extends object>(value: T): Store<T> {
  if (!isWrappable(value)) {
    throw new TypeError("[vynn/core] $store() expects a plain object or array.");
  }

  return wrap(value);
}
