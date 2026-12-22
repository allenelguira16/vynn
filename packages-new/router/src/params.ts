import { useRouteContext, useRouteSearch } from "./context.js";
import { currentLocation } from "./location.js";
import { getRouteParams, serializeLocation } from "./path.js";
import type { RouterInstance } from "./types.js";

type SearchWrite = string | readonly string[] | undefined;
const queued = new WeakMap<object, Map<string, SearchWrite>>();
const scheduled = new WeakSet<object>();

function getPending(router: object, key: string): { found: boolean; value?: SearchWrite } {
  const map = queued.get(router);
  return map?.has(key) ? { found: true, value: map.get(key) } : { found: false };
}

function readSearch(): Record<string, unknown> {
  try {
    useRouteContext();
    try { return useRouteSearch(); } catch {}
  } catch {
    return Object.create(null) as Record<string, unknown>;
  }

  const values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const params = new URLSearchParams(currentLocation().search);
  for (const key of params.keys()) {
    if (Object.prototype.hasOwnProperty.call(values, key)) continue;
    const all = params.getAll(key);
    values[key] = all.length > 1 ? all : all[0] ?? "";
  }
  return values;
}

function queueSearchWrite(
  router: RouterInstance<unknown>,
  key: string,
  value: SearchWrite
): void {
  let updates = queued.get(router);
  if (!updates) {
    updates = new Map();
    queued.set(router, updates);
  }
  updates.set(key, Array.isArray(value) ? [...value] : value);

  if (scheduled.has(router)) return;
  scheduled.add(router);
  queueMicrotask(() => {
    scheduled.delete(router);
    const nextUpdates = queued.get(router);
    queued.delete(router);
    if (!nextUpdates?.size) return;

    const location = router.state.location;
    const params = new URLSearchParams(location.search);
    for (const [name, next] of nextUpdates) {
      if (next === undefined) params.delete(name);
      else {
        params.delete(name);
        if (typeof next === "string") params.set(name, next);
        else for (const item of next) params.append(name, item);
      }
    }

    const query = params.toString();
    const target = location.pathname + (query ? "?" + query : "") + location.hash;
    if (target !== serializeLocation(location)) router.navigate(target);
  });
}

/** Read-only reactive path parameters scoped to the active route. */
export const $params = new Proxy(Object.create(null) as Record<string, string | undefined>, {
  get(_target, key) {
    if (typeof key !== "string") return undefined;
    try {
      const route = useRouteContext();
      return getRouteParams(route.path, route.router.state.location)[key];
    } catch {
      return undefined;
    }
  },
  set() { throw new TypeError("Route parameters are read-only."); },
  deleteProperty() { throw new TypeError("Route parameters are read-only."); },
  defineProperty() { throw new TypeError("Route parameters are read-only."); }
});

/** URL query state. Repeated keys read as arrays; writes are batched per microtask. */
export const $search = new Proxy(Object.create(null) as Record<string, unknown>, {
  get(_target, key) {
    if (typeof key !== "string") return undefined;
    let router: RouterInstance<unknown> | undefined;
    try { router = useRouteContext().router; } catch {}
    if (router) {
      const pending = getPending(router, key);
      if (pending.found) return Array.isArray(pending.value) ? [...pending.value] : pending.value;
    }
    const value = readSearch()[key];
    return Array.isArray(value) ? [...value] : value;
  },
  set(_target, key, value) {
    if (typeof key !== "string") return false;
    if (
      value !== undefined &&
      typeof value !== "string" &&
      (!Array.isArray(value) || !value.every(item => typeof item === "string"))
    ) {
      throw new TypeError("Search values must be strings, string arrays, or undefined.");
    }
    let router: RouterInstance<unknown>;
    try { router = useRouteContext().router; } catch {
      throw new Error("$search can only be written inside an active Router.");
    }
    queueSearchWrite(router, key, value as SearchWrite);
    return true;
  },
  deleteProperty(_target, key) {
    if (typeof key !== "string") return false;
    let router: RouterInstance<unknown>;
    try { router = useRouteContext().router; } catch {
      throw new Error("$search can only be written inside an active Router.");
    }
    queueSearchWrite(router, key, undefined);
    return true;
  },
  defineProperty() {
    throw new TypeError("Use assignment to write search parameters.");
  },
  ownKeys() {
    const keys = new Set(Object.keys(readSearch()));
    let router: RouterInstance<unknown> | undefined;
    try { router = useRouteContext().router; } catch {}
    const pending = router ? queued.get(router) : undefined;
    for (const [key, value] of pending ?? []) {
      if (value === undefined) keys.delete(key);
      else keys.add(key);
    }
    return [...keys];
  },
  has(_target, key) {
    if (typeof key !== "string") return false;
    let router: RouterInstance<unknown> | undefined;
    try { router = useRouteContext().router; } catch {}
    const pending = router ? getPending(router, key) : { found: false };
    if (pending.found) return pending.value !== undefined;
    return Object.prototype.hasOwnProperty.call(readSearch(), key);
  },
  getOwnPropertyDescriptor(_target, key) {
    if (typeof key !== "string") return undefined;
    const value = Reflect.get(this, key);
    return value === undefined
      ? undefined
      : { configurable: true, enumerable: true, writable: true, value };
  }
});
