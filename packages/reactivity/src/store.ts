import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  notify,
  runWithComputation,
  track,
  type Computation,
  type Source,
} from "./graph";
import { getOwner, runWithOwner } from "./owner";
import {
  isPromiseLike,
  isReactiveGenerator,
  runReactiveGenerator,
  type ReactiveGeneratorRun,
  PendingReadError,
  registerPending,
  reportPendingRead,
} from "./async";
import {
  isRef,
  isWritableRef,
  type ReactiveRef,
} from "./ref";
import {
  allocateResourceID,
  createResourceScopeRunner,
  readResourceValue,
  writeResourceValue,
} from "./resource-runtime";

type StoreArrayValue<T> = T extends ReactiveRef<unknown> ? T : StoreValue<T>;
type StoreCollectionValue<T> = T extends ReactiveRef<unknown> ? T : StoreValue<T>;

export type StoreValue<T> =
  T extends ReactiveRef<infer Value> ? Value :
  T extends Function | Date | Error | RegExp | PromiseLike<unknown> ? T :
  T extends Map<infer Key, infer Value> ? Map<Key, StoreCollectionValue<Value>> :
  T extends ReadonlyMap<infer Key, infer Value> ? ReadonlyMap<Key, StoreCollectionValue<Value>> :
  T extends Set<infer Value> ? Set<StoreCollectionValue<Value>> :
  T extends ReadonlySet<infer Value> ? ReadonlySet<StoreCollectionValue<Value>> :
  T extends WeakMap<infer Key extends object, infer Value> ? WeakMap<Key, Value> :
  T extends WeakSet<infer Value extends object> ? WeakSet<Value> :
  T extends readonly unknown[] ? { [Key in keyof T]: StoreArrayValue<T[Key]> } :
  T extends object ? { [Key in keyof T]: StoreValue<T[Key]> } :
  T;

export type Store<T extends object> = StoreValue<T> & object;
export type StoreInitializer<T extends object> =
  (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>;

const ITERATE = Symbol("vynn.store.iterate");
const SIZE = Symbol("vynn.store.size");
const ARRAY_MUTATORS = new Set<PropertyKey>([
  "copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift",
]);
const rawToProxy = new WeakMap<object, object>();
const proxyToRaw = new WeakMap<object, object>();
const dependencies = new WeakMap<object, Map<unknown, Source>>();
const methodCache = new WeakMap<object, Map<PropertyKey, Function>>();

function sourceFor(target: object, key: unknown): Source {
  let sources = dependencies.get(target);
  if (!sources) dependencies.set(target, sources = new Map());
  let source = sources.get(key);
  if (!source) sources.set(key, source = {});
  return source;
}

function trackKey(target: object, key: unknown): void {
  track(sourceFor(target, key));
}

function notifyKey(target: object, key: unknown): void {
  const source = dependencies.get(target)?.get(key);
  if (source) notify(source);
}

function raw<T>(value: T): T {
  if (value !== null && (typeof value === "object" || typeof value === "function")) {
    return (proxyToRaw.get(value as object) ?? value) as T;
  }
  return value;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isArrayIndex(key: PropertyKey): boolean {
  return typeof key === "string" && /^(0|[1-9]\d*)$/.test(key);
}

function cachedMethod<Method extends Function>(
  target: object,
  key: PropertyKey,
  create: () => Method,
): Method {
  let methods = methodCache.get(target);
  if (!methods) methodCache.set(target, methods = new Map());
  let method = methods.get(key) as Method | undefined;
  if (!method) {
    method = create();
    methods.set(key, method);
  }
  return method;
}

function wrap<T>(value: T): T {
  const normalized = raw(value);
  if (normalized !== value) return wrap(normalized);
  if (value === null || typeof value !== "object" || isRef(value)) return value;

  if (
    Array.isArray(value) ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof WeakMap ||
    value instanceof WeakSet ||
    isPlainObject(value)
  ) {
    return createStoreProxy(value as object) as T;
  }

  return value;
}

function getMapProperty(
  target: Map<unknown, unknown>,
  key: PropertyKey,
  receiver: object,
): unknown {
  if (key === "size") {
    trackKey(target, SIZE);
    return target.size;
  }
  if (key === "get") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalizedKey = raw(mapKey);
      trackKey(target, normalizedKey);
      return wrap(target.get(normalizedKey));
    });
  }
  if (key === "has") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalizedKey = raw(mapKey);
      trackKey(target, normalizedKey);
      return target.has(normalizedKey);
    });
  }
  if (key === "set") {
    return cachedMethod(target, key, () => (mapKey: unknown, value: unknown) => {
      const normalizedKey = raw(mapKey);
      const next = raw(value);
      const hadKey = target.has(normalizedKey);
      const previous = target.get(normalizedKey);
      target.set(normalizedKey, next);
      if (!hadKey || !Object.is(previous, next)) batch(() => {
        if (!hadKey) notifyKey(target, SIZE);
        notifyKey(target, normalizedKey);
        notifyKey(target, ITERATE);
      });
      return receiver;
    });
  }
  if (key === "delete") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalizedKey = raw(mapKey);
      const hadKey = target.has(normalizedKey);
      const deleted = target.delete(normalizedKey);
      if (deleted && hadKey) batch(() => {
        notifyKey(target, normalizedKey);
        notifyKey(target, SIZE);
        notifyKey(target, ITERATE);
      });
      return deleted;
    });
  }
  if (key === "clear") {
    return cachedMethod(target, key, () => () => {
      if (target.size === 0) return;
      batch(() => {
        for (const mapKey of target.keys()) notifyKey(target, mapKey);
        target.clear();
        notifyKey(target, SIZE);
        notifyKey(target, ITERATE);
      });
    });
  }
  if (key === "keys") {
    return cachedMethod(target, key, () => () => {
      trackKey(target, ITERATE);
      return (function* () {
        for (const mapKey of target.keys()) yield wrap(mapKey);
      })();
    });
  }
  if (key === "values") {
    return cachedMethod(target, key, () => () => {
      trackKey(target, ITERATE);
      return (function* () {
        for (const value of target.values()) yield wrap(value);
      })();
    });
  }
  if (key === "entries" || key === Symbol.iterator) {
    return cachedMethod(target, key, () => () => {
      trackKey(target, ITERATE);
      return (function* () {
        for (const [mapKey, value] of target.entries()) {
          yield [wrap(mapKey), wrap(value)] as const;
        }
      })();
    });
  }
  if (key === "forEach") {
    return cachedMethod(target, key, () => (
      callback: (value: unknown, mapKey: unknown, map: object) => void,
      thisArg?: unknown,
    ) => {
      trackKey(target, ITERATE);
      target.forEach((value, mapKey) => {
        callback.call(thisArg, wrap(value), wrap(mapKey), receiver);
      });
    });
  }
  if (key === Symbol.toStringTag) return "Map";

  trackKey(target, key);
  return Reflect.get(target, key, target);
}

function getSetProperty(
  target: Set<unknown>,
  key: PropertyKey,
  receiver: object,
): unknown {
  if (key === "size") {
    trackKey(target, SIZE);
    return target.size;
  }
  if (key === "has") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value);
      trackKey(target, normalized);
      return target.has(normalized);
    });
  }
  if (key === "add") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value);
      if (!target.has(normalized)) {
        target.add(normalized);
        batch(() => {
          notifyKey(target, normalized);
          notifyKey(target, SIZE);
          notifyKey(target, ITERATE);
        });
      }
      return receiver;
    });
  }
  if (key === "delete") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value);
      const deleted = target.delete(normalized);
      if (deleted) batch(() => {
        notifyKey(target, normalized);
        notifyKey(target, SIZE);
        notifyKey(target, ITERATE);
      });
      return deleted;
    });
  }
  if (key === "clear") {
    return cachedMethod(target, key, () => () => {
      if (target.size === 0) return;
      batch(() => {
        for (const value of target.values()) notifyKey(target, value);
        target.clear();
        notifyKey(target, SIZE);
        notifyKey(target, ITERATE);
      });
    });
  }
  if (key === "keys" || key === "values" || key === Symbol.iterator) {
    return cachedMethod(target, key, () => () => {
      trackKey(target, ITERATE);
      return (function* () {
        for (const value of target.values()) yield wrap(value);
      })();
    });
  }
  if (key === "entries") {
    return cachedMethod(target, key, () => () => {
      trackKey(target, ITERATE);
      return (function* () {
        for (const value of target.values()) {
          const wrapped = wrap(value);
          yield [wrapped, wrapped] as const;
        }
      })();
    });
  }
  if (key === "forEach") {
    return cachedMethod(target, key, () => (
      callback: (value: unknown, valueAgain: unknown, set: object) => void,
      thisArg?: unknown,
    ) => {
      trackKey(target, ITERATE);
      target.forEach(value => {
        const wrapped = wrap(value);
        callback.call(thisArg, wrapped, wrapped, receiver);
      });
    });
  }
  if (key === Symbol.toStringTag) return "Set";

  trackKey(target, key);
  return Reflect.get(target, key, target);
}

function getWeakMapProperty(
  target: WeakMap<object, unknown>,
  key: PropertyKey,
  receiver: object,
): unknown {
  if (key === "get") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalized = raw(mapKey) as object;
      trackKey(target, normalized);
      return wrap(target.get(normalized));
    });
  }
  if (key === "has") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalized = raw(mapKey) as object;
      trackKey(target, normalized);
      return target.has(normalized);
    });
  }
  if (key === "set") {
    return cachedMethod(target, key, () => (mapKey: unknown, value: unknown) => {
      const normalized = raw(mapKey) as object;
      const next = raw(value);
      const hadKey = target.has(normalized);
      const previous = target.get(normalized);
      target.set(normalized, next);
      if (!hadKey || !Object.is(previous, next)) batch(() => notifyKey(target, normalized));
      return receiver;
    });
  }
  if (key === "delete") {
    return cachedMethod(target, key, () => (mapKey: unknown) => {
      const normalized = raw(mapKey) as object;
      const deleted = target.delete(normalized);
      if (deleted) batch(() => notifyKey(target, normalized));
      return deleted;
    });
  }
  if (key === Symbol.toStringTag) return "WeakMap";
  trackKey(target, key);
  return Reflect.get(target, key, target);
}

function getWeakSetProperty(
  target: WeakSet<object>,
  key: PropertyKey,
  receiver: object,
): unknown {
  if (key === "has") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value) as object;
      trackKey(target, normalized);
      return target.has(normalized);
    });
  }
  if (key === "add") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value) as object;
      if (!target.has(normalized)) {
        target.add(normalized);
        batch(() => notifyKey(target, normalized));
      }
      return receiver;
    });
  }
  if (key === "delete") {
    return cachedMethod(target, key, () => (value: unknown) => {
      const normalized = raw(value) as object;
      const deleted = target.delete(normalized);
      if (deleted) batch(() => notifyKey(target, normalized));
      return deleted;
    });
  }
  if (key === Symbol.toStringTag) return "WeakSet";
  trackKey(target, key);
  return Reflect.get(target, key, target);
}

function createStoreProxy<T extends object>(target: T): T {
  const existing = rawToProxy.get(target);
  if (existing) return existing as T;

  let proxy!: T;
  proxy = new Proxy(target, {
    get(current, key, receiver) {
      if (key === Symbol.for("vynn.store.raw")) return current;
      if (current instanceof Map) return getMapProperty(current, key, receiver);
      if (current instanceof Set) return getSetProperty(current, key, receiver);
      if (current instanceof WeakMap) {
        return getWeakMapProperty(current as WeakMap<object, unknown>, key, receiver);
      }
      if (current instanceof WeakSet) {
        return getWeakSetProperty(current as WeakSet<object>, key, receiver);
      }

      trackKey(current, key);
      if (Array.isArray(current) && ARRAY_MUTATORS.has(key)) {
        return cachedMethod(current, key, () => {
          const native = Reflect.get(Array.prototype, key) as (...args: unknown[]) => unknown;
          return (...args: unknown[]) => batch(() => native.apply(receiver, args));
        });
      }

      const value = Reflect.get(current, key, receiver);
      if (isRef(value)) {
        return Array.isArray(current) && isArrayIndex(key) ? value : value.value;
      }
      return wrap(value);
    },

    set(current, key, value, receiver) {
      const previous = Reflect.get(current, key, receiver);
      const next = raw(value);
      const hadKey = Object.prototype.hasOwnProperty.call(current, key);

      if (!Array.isArray(current) && isWritableRef(previous) && !isRef(next)) {
        previous.value = next;
        return true;
      }

      const oldLength = Array.isArray(current) ? current.length : undefined;
      const success = Reflect.set(current, key, next, receiver);
      if (!success || Object.is(previous, next)) return success;

      batch(() => {
        notifyKey(current, key);
        if (!hadKey) notifyKey(current, ITERATE);

        if (Array.isArray(current) && key !== "length" && isArrayIndex(key) &&
            Number(key) >= (oldLength ?? 0)) {
          notifyKey(current, "length");
        }
        if (Array.isArray(current) && key === "length") {
          notifyKey(current, "length");
          notifyKey(current, ITERATE);
          for (const [dependencyKey, source] of dependencies.get(current) ?? []) {
            if (isArrayIndex(dependencyKey as PropertyKey) &&
                Number(dependencyKey) >= Number(value)) notify(source);
          }
        }
      });
      return success;
    },

    deleteProperty(current, key) {
      const hadKey = Object.prototype.hasOwnProperty.call(current, key);
      const success = Reflect.deleteProperty(current, key);
      if (success && hadKey) batch(() => {
        notifyKey(current, key);
        notifyKey(current, ITERATE);
      });
      return success;
    },

    has(current, key) {
      trackKey(current, key);
      return Reflect.has(current, key);
    },

    ownKeys(current) {
      trackKey(current, ITERATE);
      return Reflect.ownKeys(current);
    },
  });

  rawToProxy.set(target, proxy);
  proxyToRaw.set(proxy, target);
  return proxy;
}

function createAsyncStore<T extends object>(
  initializer: StoreInitializer<T>,
): Store<T> {
  const owner = getOwner();
  if (owner?.disposed || owner?.disposing) {
    throw new Error("[vynn/reactivity]: Cannot create a store inside a disposed Owner.");
  }

  const valueSource: Source = {};
  const pendingSource: Source = {};
  let current: Store<T> | undefined;
  let pending = false;
  let error: unknown;
  let hasError = false;
  let promise: Promise<unknown> | undefined;
  let version = 0;
  let controller: AbortController | undefined;
  let cancelGenerator: (() => void) | undefined;
  let resourceID: string | undefined;
  let runInResourceScope: <Value>(callback: () => Value) => Value = callback => callback();
  let shouldWriteResource = false;
  let computation: Computation | undefined;

  const readRoot = (shouldTrack = true): Store<T> => {
    if (shouldTrack) track(valueSource);
    if (pending && promise) {
      reportPendingRead(promise);
      throw new PendingReadError(promise, valueSource);
    }
    if (hasError) throw error;
    if (!current) throw new Error("[vynn/reactivity]: Async store has no resolved root value.");
    return current;
  };

  const setPending = (next: Promise<unknown>): void => {
    const changed = !pending || promise !== next;
    pending = true;
    promise = next;
    if (changed) batch(() => {
      notify(valueSource);
      notify(pendingSource);
    });
  };

  const finish = (run: number, value: T | undefined, failed = false, cause?: unknown): void => {
    if (
      run !== version ||
      owner?.disposed ||
      owner?.disposing ||
      computation?.disposed ||
      computation?.disposing
    ) return;

    let nextStore: Store<T> | undefined;
    if (!failed) {
      try {
        const normalized = raw(value);
        if (
          normalized === null ||
          typeof normalized !== "object" ||
          !isPlainObject(normalized)
        ) {
          failed = true;
          cause = new TypeError("[vynn/reactivity]: An async $store() initializer must resolve to a plain object.");
        } else {
          nextStore = wrap(normalized) as Store<T>;
        }
      } catch (error) {
        failed = true;
        cause = error;
      }
    }

    pending = false;
    promise = undefined;
    controller = undefined;
    if (failed) {
      error = cause;
      hasError = true;
    } else {
      current = nextStore;
      error = undefined;
      hasError = false;
      if (shouldWriteResource && resourceID !== undefined) {
        runInResourceScope(() => writeResourceValue(resourceID, raw(nextStore)));
      }
    }
    batch(() => {
      notify(valueSource);
      notify(pendingSource);
    });
  };

  const cancelActiveRun = (): void => {
    version++;
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    promise = undefined;
  };

  const target = {};
  const store = new Proxy(target, {
    get(_target, key) {
      return Reflect.get(readRoot(), key, current);
    },
    set(_target, key, value) {
      return Reflect.set(readRoot(false), key, value, current);
    },
    deleteProperty(_target, key) {
      return Reflect.deleteProperty(readRoot(false), key);
    },
    has(_target, key) {
      return Reflect.has(readRoot(), key);
    },
    ownKeys() {
      return Reflect.ownKeys(readRoot());
    },
    getOwnPropertyDescriptor(_target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(readRoot(), key);
      return descriptor ? { ...descriptor, configurable: true } : undefined;
    },
    defineProperty(_target, key, descriptor) {
      return Reflect.defineProperty(readRoot(false), key, descriptor);
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(readRoot());
    },
  }) as Store<T>;

  registerPending(store, pendingSource, () => pending, () => promise);
  resourceID = allocateResourceID(store);
  runInResourceScope = createResourceScopeRunner(resourceID);
  const hydrated = runInResourceScope(() => readResourceValue<T>(resourceID));
  if (typeof window !== "undefined") {
    const debug = (window as Window & {
      __vynnE2EDebug?: {
        storeReads: Array<{ id: string | undefined; found: boolean }>;
      };
    }).__vynnE2EDebug;
    debug?.storeReads.push({ id: resourceID, found: hydrated.found });
  }
  if (hydrated.found) {
    const normalized = raw(hydrated.value);
    if (
      normalized === null ||
      typeof normalized !== "object" ||
      !isPlainObject(normalized)
    ) {
      throw new TypeError("[vynn/reactivity]: A hydrated async $store() value must be a plain object.");
    }
    current = wrap(normalized) as Store<T>;
    // Hydrated stores intentionally retain their existing no-rerun behavior.
    return store;
  }

  const runInitializer = (): void => {
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    promise = undefined;

    const run = ++version;
    let result: T | PromiseLike<T> | Generator<unknown, T, unknown>;

    try {
      if (initializer.length > 0) {
        controller = new AbortController();
        result = runInResourceScope(() =>
          owner
            ? runWithOwner(owner, () => initializer(controller!.signal))
            : initializer(controller!.signal),
        );
      } else {
        result = runInResourceScope(() =>
          owner
            ? runWithOwner(owner, () => initializer(undefined as never))
            : initializer(undefined as never),
        );
      }
    } catch (cause) {
      // Async store initializers can depend on another pending resource.
      // The read itself is tracked, so that resource's settlement reruns us.
      if (cause instanceof PendingReadError) setPending(cause.promise);
      else finish(run, undefined, true, cause);
      return;
    }

    if (isReactiveGenerator<T>(result)) {
      let runner: ReactiveGeneratorRun<T>;
      try {
        runner = runReactiveGenerator(
          result,
          (callback, shouldTrack) => runInResourceScope(() => {
            const invoke = () => owner ? runWithOwner(owner, callback) : callback();
            return computation
              ? runWithComputation(computation, invoke, shouldTrack)
              : invoke();
          }),
          () =>
            run === version &&
            !owner?.disposed &&
            !owner?.disposing &&
            !computation?.disposed &&
            !computation?.disposing,
        );
      } catch (cause) {
        finish(run, undefined, true, cause);
        return;
      }

      cancelGenerator = runner.pending ? runner.cancel : undefined;
      if (runner.pending) {
        shouldWriteResource = true;
        setPending(runner.promise);
        void runner.promise.then(
          value => {
            if (run === version) cancelGenerator = undefined;
            finish(run, value);
          },
          cause => {
            if (run === version) cancelGenerator = undefined;
            finish(run, undefined, true, cause);
          },
        );
      } else {
        finish(run, runner.value);
      }
    } else {
      let promiseLike: boolean;
      try {
        promiseLike = isPromiseLike<T>(result);
      } catch (cause) {
        finish(run, undefined, true, cause);
        return;
      }

      if (promiseLike) {
        const currentPromise = Promise.resolve(result);
        shouldWriteResource = true;
        setPending(currentPromise);
        void currentPromise.then(
          value => finish(run, value),
          cause => finish(run, undefined, true, cause),
        );
      } else {
        finish(run, result as T);
      }
    }
  };

  computation = createComputation(runInitializer, 0, { parent: owner });
  const dispose = computation.onDispose;
  computation.onDispose = () => {
    dispose?.();
    cancelActiveRun();
  };

  return store;
}
export function $store<T extends object>(initializer: StoreInitializer<T>): Store<T>;
export function $store<T extends object>(initial: T): Store<T>;
export function $store<T extends object>(
  input: T | StoreInitializer<T>,
): Store<T> {
  assertNotInComputedGetter("$store");
  return typeof input === "function"
    ? createAsyncStore(input as StoreInitializer<T>)
    : wrap(input) as Store<T>;
}
