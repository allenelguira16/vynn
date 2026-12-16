import { $store, batch } from "vynn-rewrite";

import type { Location, RouterInstance } from "./types";

import { useRouterLocation } from "./context";

type LocationNavigation = Pick<RouterInstance<unknown>, "navigate" | "replace">;

const locationNavigations = new WeakMap<Location, LocationNavigation>();
const navigationRegistrations: {
  location: Location;
  navigation: LocationNavigation;
}[] = [];

/** Associates a router's reactive location with its instance navigation methods. */
export function registerLocationNavigation(
  location: Location,
  navigation: LocationNavigation,
): () => void {
  const registration = { location, navigation };
  locationNavigations.set(location, navigation);

  // The fallback registry is only needed for browser calls made outside an
  // owner. Keeping it server-side would retain every request's router.
  if (!import.meta.env.SSR) {
    navigationRegistrations.push(registration);
  }

  return () => {
    if (locationNavigations.get(location) === navigation) {
      locationNavigations.delete(location);
    }

    if (!import.meta.env.SSR) {
      const index = navigationRegistrations.indexOf(registration);
      if (index !== -1) {
        navigationRegistrations.splice(index, 1);
      }
    }
  };
}

/**
 * Fallback location store for consumers outside a Router. Each Router has its
 * own store so route state remains scoped to that Router and concurrent SSR
 * renders never share request-specific state.
 */
const defaultLocation = $store<Location>({
  pathname: !import.meta.env.SSR ? window.location.pathname : "/",
  search: !import.meta.env.SSR ? window.location.search : "",
  hash: !import.meta.env.SSR ? window.location.hash : "",
});

/**
 * Reactive location facade. Inside a Router it reads and writes that Router's
 * request-local store; outside a Router it uses the browser/default store.
 */
export const $location = new Proxy(defaultLocation, {
  get(target, property) {
    let location: Location;

    try {
      location = useRouterLocation();
    } catch {
      location = target;
    }

    return Reflect.get(location, property, location);
  },

  set() {
    throw new TypeError("Location is read-only. Use router navigation APIs to change the URL.");
  },

  deleteProperty() {
    throw new TypeError("Location is read-only. Use router navigation APIs to change the URL.");
  },

  defineProperty() {
    throw new TypeError("Location is read-only. Use router navigation APIs to change the URL.");
  },
}) as Readonly<Location>;

if (!import.meta.env.SSR) {
  const syncDefaultLocation = () => {
    updateDefaultLocation({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    });
  };

  window.addEventListener("popstate", syncDefaultLocation);
  window.addEventListener("hashchange", syncDefaultLocation);
}

/**
 * Returns the current router location when called inside a route owner.
 * Async callbacks without an owner use the browser-level fallback store;
 * callers working with independent router instances can pass their location
 * explicitly to navigate() or replace().
 */
export function currentLocation(): Location {
  try {
    return useRouterLocation();
  } catch {
    return $location as Location;
  }
}

/** Parses a URL into the location shape used by the router. */
export function parseLocation(url?: string): Location {
  const fallback = !import.meta.env.SSR
    ? window.location.pathname + window.location.search + window.location.hash
    : "/";
  const base = !import.meta.env.SSR ? window.location.origin : "http://vynn.local";
  const parsed = new URL(url || fallback, base);

  return {
    pathname: parsed.pathname,
    search: parsed.search,
    hash: parsed.hash,
  };
}

/** Updates a location store from a parsed URL. */
export function updateLocation(target: Location, next: Location): void {
  batch(() => {
    if (target.pathname !== next.pathname) {
      target.pathname = next.pathname;
    }

    if (target.search !== next.search) {
      target.search = next.search;
    }

    if (target.hash !== next.hash) {
      target.hash = next.hash;
    }
  });
}

/** Synchronizes the fallback store without resolving the Router context. */
export function updateDefaultLocation(next: Location): void {
  updateLocation(defaultLocation, next);
}

function updateUrl(path: string, location: Location, historyAction: "push" | "replace"): void {
  const base = !import.meta.env.SSR
    ? window.location.origin + location.pathname + location.search + location.hash
    : "http://vynn.local" + location.pathname + location.search + location.hash;
  const target = new URL(path, base);

  if (!import.meta.env.SSR && target.origin !== window.location.origin) {
    window.location.assign(target.href);
    return;
  }

  const next = {
    pathname: target.pathname,
    search: target.search,
    hash: target.hash,
  };

  if (
    next.pathname === location.pathname &&
    next.search === location.search &&
    next.hash === location.hash
  ) {
    return;
  }

  if (!import.meta.env.SSR) {
    const url = target.pathname + target.search + target.hash;

    if (historyAction === "replace") {
      history.replaceState(null, "", url);
    } else {
      history.pushState(null, "", url);
    }

    const current = parseLocation(window.location.href);

    // Keep both the active Router and fallback location up to date.
    const mutableLocation = location === $location ? defaultLocation : location;
    updateLocation(mutableLocation, current);
    updateDefaultLocation(current);

    // pushState/replaceState do not perform native fragment scrolling.
    // Route updates commit synchronously, so the target can be resolved here.
    if (target.hash) {
      let id = target.hash.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        // Keep the literal fragment when it contains malformed escapes.
      }

      const targetElement = document.getElementById(id) ?? document.getElementsByName(id).item(0);
      if (targetElement && typeof targetElement.scrollIntoView === "function") {
        targetElement.scrollIntoView();
      }
    }
  } else {
    updateLocation(location, next);
  }
}

function getLocationNavigation(location: Location): LocationNavigation | undefined {
  const navigation = locationNavigations.get(location);
  if (navigation) return navigation;

  // Preserve the no-argument navigate()/replace() helpers for browser code
  // running outside a route owner. In a multi-router app, use the instance
  // methods to avoid relying on this most-recently-created fallback.
  if (!import.meta.env.SSR && location === $location) {
    return navigationRegistrations[navigationRegistrations.length - 1]?.navigation;
  }

  return undefined;
}

/**
 * Navigates through the Router instance associated with the provided location.
 * Calls outside a Router use the browser/default location fallback.
 */
export function navigate(path: string, location = currentLocation()): void {
  const navigation = getLocationNavigation(location);
  if (navigation) {
    navigation.navigate(path);
    return;
  }

  updateUrl(path, location, "push");
}

/** Replaces the current history entry through its Router instance when available. */
export function replace(path: string, location = currentLocation()): void {
  const navigation = getLocationNavigation(location);
  if (navigation) {
    navigation.replace(path);
    return;
  }

  updateUrl(path, location, "replace");
}
