import { $store } from "@vynn-new/reactivity";
import type { Location, RouterInstance } from "./types.js";
import { useRouteContext, useRouter } from "./context.js";
import { resolvePath, serializeLocation } from "./path.js";

const fallbackLocation = $store<Location>(
  import.meta.env.SSR
    ? { pathname: "/", search: "", hash: "" }
    : { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }
);

const activeRouters: RouterLocationEntry[] = [];
type RouterLocationEntry = { router: RouterInstance<unknown>; unregister: () => void };

function registerRouter(router: RouterLocationEntry["router"]): () => void {
  const entry: RouterLocationEntry = { router, unregister: () => {} };
  entry.unregister = () => {
    const index = activeRouters.indexOf(entry);
    if (index >= 0) activeRouters.splice(index, 1);
  };
  activeRouters.push(entry);
  return entry.unregister;
}

export function initializeRouterLocation<TContext>(router: RouterInstance<TContext>): () => void {
  if (import.meta.env.SSR) return () => {};
  return registerRouter(router as unknown as RouterInstance<unknown>);
}

export function currentLocation(): Location {
  try {
    return useRouteContext().router.state.location;
  } catch {
    try { return useRouter().state.location; } catch { return fallbackLocation; }
  }
}

export const $location = new Proxy(fallbackLocation, {
  get(_target, property) {
    const location = currentLocation();
    return Reflect.get(location, property, location);
  },
  set(_target, property, value) {
    if (property !== "pathname" && property !== "search" && property !== "hash") {
      throw new TypeError("Only pathname, search, and hash can be assigned on $location.");
    }
    if (typeof value !== "string") {
      throw new TypeError("$location fields must be strings.");
    }

    const visibleLocation = currentLocation();
    const router = currentRouter(visibleLocation);
    const baseLocation = router?.state.location ?? visibleLocation;
    const nextValue = property === "search"
      ? value && !value.startsWith("?") ? "?" + value : value
      : property === "hash"
        ? value && !value.startsWith("#") ? "#" + value : value
        : value;
    const nextLocation = { ...baseLocation, [property]: nextValue };

    if (router) {
      // Preserve the legacy writable $location API while routing the update
      // through history so the URL, reactive route state, and scroll lifecycle
      // stay in sync.
      router.navigate(serializeLocation(nextLocation));
    } else if (import.meta.env.SSR) {
      fallbackLocation[property] = nextValue;
    } else {
      const target = new URL(serializeLocation(nextLocation), window.location.origin);
      window.history.pushState(window.history.state, "", target.href);
      fallbackLocation.pathname = target.pathname;
      fallbackLocation.search = target.search;
      fallbackLocation.hash = target.hash;
    }
    return true;
  },
  deleteProperty() {
    throw new TypeError("$location fields cannot be deleted.");
  },
  defineProperty() {
    throw new TypeError("Assign $location fields directly.");
  }
}) as Location;

function currentRouter(location: Location) {
  try { return useRouteContext().router; } catch {}
  try { return useRouter(); } catch {}

  // An explicitly supplied router location keeps imperative navigation scoped
  // to its own instance even when multiple routers are mounted.
  for (let index = activeRouters.length - 1; index >= 0; index--) {
    const router = activeRouters[index]!.router;
    if (router.state.location === location) return router;
  }
  return activeRouters.at(-1)?.router;
}

if (!import.meta.env.SSR) {
  const syncFallbackLocation = () => {
    fallbackLocation.pathname = window.location.pathname;
    fallbackLocation.search = window.location.search;
    fallbackLocation.hash = window.location.hash;
  };
  window.addEventListener("popstate", syncFallbackLocation);
  window.addEventListener("hashchange", syncFallbackLocation);
}

export function navigate(to: string, location = currentLocation()): void {
  const router = currentRouter(location);
  if (router) {
    router.navigate(serializeLocation(resolvePath(to, location)));
    return;
  }
  if (!import.meta.env.SSR) {
    const base = window.location.origin + location.pathname + location.search + location.hash;
    const target = new URL(to, base);
    if (target.origin !== window.location.origin) window.location.assign(target.href);
    else {
      window.history.pushState(window.history.state, "", target.href);
      fallbackLocation.pathname = target.pathname;
      fallbackLocation.search = target.search;
      fallbackLocation.hash = target.hash;
    }
  }
}

export function replace(to: string, location = currentLocation()): void {
  const router = currentRouter(location);
  if (router) {
    router.replace(serializeLocation(resolvePath(to, location)));
    return;
  }
  if (!import.meta.env.SSR) {
    const base = window.location.origin + location.pathname + location.search + location.hash;
    const target = new URL(to, base);
    if (target.origin !== window.location.origin) window.location.replace(target.href);
    else {
      window.history.replaceState(window.history.state, "", target.href);
      fallbackLocation.pathname = target.pathname;
      fallbackLocation.search = target.search;
      fallbackLocation.hash = target.hash;
    }
  }
}
