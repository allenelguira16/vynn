import {
  batch
} from "@vynn-new/reactivity";
import type {
  Location,
  MatchedRoute,
  Route,
  RouterInstance,
  RouterOptions,
  RouterState
} from "./types.js";
import { createBrowserHistory, createMemoryHistory } from "./history.js";
import { findRouteBranch, compileRoutes } from "./matcher.js";
import { parseLocation } from "./path.js";
import { initializeRouterLocation } from "./location.js";
import {
  attachRouterRuntime,
  createLocationState,
  createNavigationState,
  getRouterRuntime
} from "./runtime.js";

type Preloadable = Route["component"] & {
  preload?: () => Promise<unknown> | undefined;
};

function snapshot(location: Location): Location {
  return { pathname: location.pathname, search: location.search, hash: location.hash };
}

function serialize(location: Location): string {
  return location.pathname + location.search + location.hash;
}

function sameBranch<TContext>(
  left: readonly MatchedRoute<TContext>[],
  right: readonly MatchedRoute<TContext>[]
): boolean {
  return left.length === right.length && left.every((value, index) => value.node === right[index]?.node);
}

function preloadChangedBranch<TContext>(
  current: readonly MatchedRoute<TContext>[],
  next: readonly MatchedRoute<TContext>[]
): Promise<unknown> | undefined {
  const active = new Set(current.map(match => match.node));
  const tasks: Promise<unknown>[] = [];
  for (const match of next) {
    if (active.has(match.node)) continue;
    const preload = (match.route.component as Preloadable).preload;
    if (typeof preload !== "function") continue;
    const result = preload();
    if (result) tasks.push(result);
  }
  return tasks.length > 0 ? Promise.allSettled(tasks) : undefined;
}

export function createRouter<TContext = undefined>(
  options: RouterOptions<TContext>
): RouterInstance<TContext> {
  const compiled = compileRoutes(options.routes);
  const ownsHistory = options.history === undefined;
  const history = options.history ?? (
    import.meta.env.SSR
      ? createMemoryHistory({ initialEntries: [options.url ?? "/"] })
      : createBrowserHistory(options.url, { scrollRestoration: options.scrollRestoration })
  );
  const initialLocation = parseLocation(history.location);
  const location = createLocationState(initialLocation);
  const navigation = createNavigationState();
  const state: RouterState = { location, navigation };
  const router: RouterInstance<TContext> = {
    routes: options.routes,
    context: options.context as TContext,
    history,
    state,
    notFound: options.notFound,
    navigate(to) { history.push(to); },
    replace(to) { history.replace(to); },
    dispose() {
      const runtime = getRouterRuntime(router);
      if (runtime.disposed) return;
      runtime.disposed = true;
      runtime.revision++;
      runtime.stopListening();
      unregisterLocation();
      if (ownsHistory) history.dispose?.();
    }
  };

  const unregisterLocation = initializeRouterLocation(router);
  const initialBranch = findRouteBranch(compiled, initialLocation);
  const runtime = attachRouterRuntime(router, initialBranch, () => {});
  if (initialBranch.some(match =>
    match.route.beforeLoad !== undefined || match.route.search !== undefined
  )) {
    navigation.status = "pending";
    navigation.location = snapshot(initialLocation);
  }

  runtime.stopListening = history.listen(next => {
    if (runtime.disposed) return;
    const revision = ++runtime.revision;
    const previousLocation = snapshot(location);
    const nextLocation = parseLocation(next);
    const nextBranch = findRouteBranch(compiled, nextLocation);
    const changed = !sameBranch(runtime.branch.value, nextBranch);
    const activeNodes = new Set(runtime.branch.value.map(match => match.node));
    const waitsForRoute =
      nextBranch.some(match => match.route.search !== undefined) ||
      nextBranch.some(match =>
        !activeNodes.has(match.node) && match.route.beforeLoad !== undefined
      );
    const preload = changed && !import.meta.env.SSR
      ? preloadChangedBranch(runtime.branch.value, nextBranch)
      : undefined;

    if (preload || waitsForRoute) {
      navigation.status = "pending";
      navigation.location = snapshot(nextLocation);
    }

    if (preload) {
      navigation.location = snapshot(nextLocation);
      void preload.then(() => {
        if (runtime.disposed || revision !== runtime.revision) return;
        history.onNavigationCommit?.(serialize(previousLocation), serialize(nextLocation), changed);
        batch(() => {
          runtime.branch.value = nextBranch;
          location.pathname = nextLocation.pathname;
          location.search = nextLocation.search;
          location.hash = nextLocation.hash;
          navigation.status = waitsForRoute ? "pending" : "idle";
          navigation.location = waitsForRoute ? snapshot(nextLocation) : null;
        });
      });
      return;
    }

    history.onNavigationCommit?.(serialize(previousLocation), serialize(nextLocation), changed);
    batch(() => {
      if (changed) runtime.branch.value = nextBranch;
      location.pathname = nextLocation.pathname;
      location.search = nextLocation.search;
      location.hash = nextLocation.hash;
      navigation.status = waitsForRoute ? "pending" : "idle";
      navigation.location = waitsForRoute ? snapshot(nextLocation) : null;
    });
  });

  return router;
}
