import type { RouteParams } from "./types";

import { useRoutePath, useRouteSearch } from "./context";
import { currentLocation, navigate } from "./location";
import { parseSearchValues } from "./search";
import { getRouteParam } from "./path";

type SearchWriteValue = string | readonly string[] | undefined;

const pendingUpdates = new WeakMap<object, Map<string, SearchWriteValue>>();
const scheduledLocations = new WeakSet<object>();

/**
 * Queues synchronous property writes and commits them as one URL navigation.
 * The captured location keeps multi-router updates scoped to its owner even
 * though the microtask itself runs outside the active owner scope.
 */
function queueSearchUpdate(
  location: ReturnType<typeof currentLocation>,
  key: string,
  value: SearchWriteValue,
): void {
  const stableValue = Array.isArray(value) ? [...value] : value;
  let updates = pendingUpdates.get(location);
  if (!updates) {
    updates = new Map();
    pendingUpdates.set(location, updates);
  }

  updates.set(
    key,
    Array.isArray(stableValue) && stableValue.length === 0 ? undefined : stableValue,
  );

  if (scheduledLocations.has(location)) return;
  scheduledLocations.add(location);

  queueMicrotask(() => {
    scheduledLocations.delete(location);
    const pending = pendingUpdates.get(location);
    pendingUpdates.delete(location);
    if (!pending?.size) return;

    const params = new URLSearchParams(location.search);
    for (const [name, nextValue] of pending) {
      if (nextValue === undefined) {
        params.delete(name);
      } else if (typeof nextValue === "string") {
        params.set(name, nextValue);
      } else {
        params.delete(name);
        for (const entry of nextValue) params.append(name, entry);
      }
    }

    const query = params.toString();
    const destination =
      location.pathname + (query ? "?" + query : "") + location.hash;
    const current = location.pathname + location.search + location.hash;

    if (destination !== current) {
      navigate(destination, location);
    }
  });
}

function getSearchValues(): Record<string, unknown> {
  // Like $params, $search is scoped to a matched route. A component outside
  // the router must not accidentally read another router's fallback URL.
  try {
    useRoutePath();
  } catch {
    return Object.create(null) as Record<string, unknown>;
  }

  try {
    return useRouteSearch();
  } catch {
    return parseSearchValues(currentLocation().search);
  }
}

function getPendingValue(
  location: object,
  key: string,
): { found: boolean; value?: SearchWriteValue } {
  const pending = pendingUpdates.get(location);
  return pending?.has(key)
    ? { found: true, value: pending.get(key) }
    : { found: false };
}

function readSearchValue(values: Record<string, unknown>, key: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(values, key)) return undefined;
  const value = values[key];
  // Arrays are snapshots: mutating a returned array never mutates router state.
  return Array.isArray(value) ? [...value] : value;
}

/**
 * Reactive, read-only path parameters for the active route.
 */
export const $params = new Proxy(Object.create(null) as RouteParams, {
  get(_target, key) {
    if (typeof key !== "string") return undefined;

    try {
      return getRouteParam(useRoutePath(), key, currentLocation());
    } catch {
      return undefined;
    }
  },

  set() {
    throw new TypeError("Route parameters are read-only.");
  },

  deleteProperty() {
    throw new TypeError("Route parameters are read-only.");
  },

  defineProperty() {
    throw new TypeError("Route parameters are read-only.");
  },
});

/**
 * Route-aware reactive query state.
 *
 * Without a route schema, values are strings or repeated-value string arrays.
 * With a Standard Schema route definition, reads expose its validated output.
 * Writes always use URL input values (string, string[], or undefined).
 */
export const $search = new Proxy(Object.create(null) as Record<string, any>, {
  get(_target, key) {
    if (key === Symbol.toStringTag) return "SearchParams";
    if (typeof key !== "string") return undefined;

    const location = currentLocation();
    const pending = getPendingValue(location, key);
    if (pending.found) {
      return Array.isArray(pending.value) ? [...pending.value] : pending.value;
    }

    return readSearchValue(getSearchValues(), key);
  },

  set(_target, key, value) {
    if (typeof key !== "string") return false;

    if (
      value !== undefined &&
      typeof value !== "string" &&
      (!Array.isArray(value) || !value.every((entry) => typeof entry === "string"))
    ) {
      throw new TypeError(
        "Search parameter values must be strings, string arrays, or undefined.",
      );
    }

    queueSearchUpdate(currentLocation(), key, value as SearchWriteValue);
    return true;
  },

  deleteProperty(_target, key) {
    if (typeof key !== "string") return false;
    queueSearchUpdate(currentLocation(), key, undefined);
    return true;
  },

  defineProperty() {
    throw new TypeError("Use property assignment to update search parameters.");
  },

  has(_target, key) {
    if (typeof key !== "string") return false;
    const location = currentLocation();
    const pending = getPendingValue(location, key);
    if (pending.found) return pending.value !== undefined;
    return Object.prototype.hasOwnProperty.call(getSearchValues(), key);
  },

  ownKeys() {
    const keys = new Set(
      Reflect.ownKeys(getSearchValues()).filter((key): key is string => typeof key === "string"),
    );
    const pending = pendingUpdates.get(currentLocation());
    for (const [key, value] of pending ?? []) {
      if (value === undefined) keys.delete(key);
      else keys.add(key);
    }
    return [...keys];
  },

  getOwnPropertyDescriptor(_target, key) {
    if (typeof key !== "string") return undefined;
    const location = currentLocation();
    const pending = getPendingValue(location, key);
    const value = pending.found
      ? Array.isArray(pending.value)
        ? [...pending.value]
        : pending.value
      : readSearchValue(getSearchValues(), key);
    return value === undefined
      ? undefined
      : { configurable: true, enumerable: true, writable: true, value };
  },
});
