import { $store, batch, untrack } from "vynn-rewrite";
import { $renderEffect } from "@vynn/reactivity";

import type {
  Location,
  Route,
  RouterInstance,
  RouterNavigationState,
  RouterOptions,
  RouterState,
} from "./types";

import { createBrowserHistory, createMemoryHistory } from "./history";
import { compileRoutes, findRouteBranch, type MatchedRoute } from "./matcher";
import {
  parseLocation,
  registerLocationNavigation,
  updateDefaultLocation,
  updateLocation,
} from "./location";
import {
  beginRouterNavigation,
  finishRouterNavigation,
  getRouterMatchState,
  publishRouterMatchState,
  setRouterMatchState,
  setRouterNavigationState,
} from "./router-state";
import { hasRouteSearchSchema } from "./route-meta";

type PreloadableComponent = Route["component"] & {
  preload?: () => Promise<unknown> | undefined;
};

function snapshotLocation(location: Location): Location {
  return {
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  };
}

function serializeLocation(location: Location): string {
  return location.pathname + location.search + location.hash;
}

function sameBranch<TContext>(
  current: readonly MatchedRoute<TContext>[],
  next: readonly MatchedRoute<TContext>[],
): boolean {
  return (
    current.length === next.length &&
    current.every((match, index) => match.node === next[index]?.node)
  );
}

/**
 * Starts loading all lazy modules selected by a resolved route branch.
 * Already-loaded lazy components do not create promises, keeping warm
 * navigations synchronous.
 */
function preloadBranch<TContext>(
  branch: readonly MatchedRoute<TContext>[],
): Promise<void> | undefined {
  const pending: Promise<unknown>[] = [];

  for (const match of branch) {
    const component = match.route.component as PreloadableComponent;
    const preload = component.preload;
    if (typeof preload !== "function") continue;

    const result = preload();
    if (result) pending.push(result);
  }

  return pending.length > 0
    ? Promise.allSettled(pending).then(() => undefined)
    : undefined;
}

/**
 * Creates an independent router instance.
 *
 * The router compiles route patterns once, resolves the destination branch
 * reactively when its location changes, and preloads that branch before
 * publishing it to the renderer. Route outlets only render the committed
 * branch.
 */
export function createRouter<TContext = undefined>(
  options: RouterOptions<TContext>,
): RouterInstance<TContext> {
  const compiledRoutes = compileRoutes(options.routes);
  const ownsHistory = options.history === undefined;
  const history =
    options.history ??
    (import.meta.env.SSR
      ? createMemoryHistory({ initialEntries: [options.url ?? "/"] })
      : createBrowserHistory(options.url, {
          scrollRestoration: options.scrollRestoration,
        }));

  const location = $store<Location>(parseLocation(history.location));
  const navigation = $store<RouterNavigationState>({
    status: "idle",
    location: null,
  });
  const state: RouterState = { location, navigation };
  const matchState = {
    value: findRouteBranch<TContext>(compiledRoutes, snapshotLocation(location)),
  };

  let disposed = false;
  let navigationRevision = 0;
  let stopNavigationEffect = () => {};
  let stopListening = () => {};
  let unregisterLocationNavigation = () => {};

  const router: RouterInstance<TContext> = {
    routes: options.routes,
    context: options.context as TContext,
    history,
    state,
    notFound: options.notFound,

    navigate(to) {
      history.push(to);
    },

    replace(to) {
      history.replace(to);
    },

    dispose() {
      if (disposed) return;

      disposed = true;
      navigationRevision++;
      finishRouterNavigation(router);
      stopNavigationEffect();
      stopListening();
      unregisterLocationNavigation();

      if (ownsHistory) {
        history.dispose?.();
      }
    },
  };

  setRouterMatchState(router, matchState);
  setRouterNavigationState(router, navigation);
  unregisterLocationNavigation = registerLocationNavigation(location, router);

  /**
   * Resolves and optionally commits a history location.
   *
   * For history-driven navigation, outlets are notified before either location
   * store changes. Their view updates are therefore queued before effects in
   * the outgoing route that depend on $location, $params, or $search.
   *
   * The reactive location effect calls this without syncing the location store
   * so direct writes to router.state.location remain supported.
   */
  const resolveNavigation = (nextLocation: Location, syncLocation: boolean) => {
    const revision = ++navigationRevision;
    const previousLocation = snapshotLocation(location);
    const nextBranch = findRouteBranch<TContext>(compiledRoutes, nextLocation);
    const branchChanged = !sameBranch(
      getRouterMatchState<TContext>(router).value,
      nextBranch,
    );
    const hasSearchValidation = nextBranch.some((match) =>
      hasRouteSearchSchema(match.route),
    );
    const hasRouteGuard = nextBranch.some((match) => Boolean(match.route.beforeLoad));
    const hasPendingNavigation = untrack(() => navigation.status === "pending");
    const waitsForRoute =
      hasSearchValidation ||
      (hasRouteGuard && (branchChanged || hasPendingNavigation));
    const preload =
      branchChanged && !import.meta.env.SSR && nextBranch.length > 0
        ? preloadBranch(nextBranch)
        : undefined;

    // Start before publishing the destination so consumers see pending while
    // a lazy module loads or a new route guard/search schema is evaluated.
    if (preload || waitsForRoute) {
      beginRouterNavigation(router, nextLocation);
    }

    const commit = () => {
      if (disposed || revision !== navigationRevision) return;

      if (syncLocation) {
        // Mark the history transition committed before publishing the branch.
        // Outlet rendering can be synchronous, and its render notification must
        // observe the pending scroll instruction as committed.
        history.onNavigationCommit?.(
          serializeLocation(previousLocation),
          serializeLocation(nextLocation),
          branchChanged,
        );
      }

      batch(() => {
        if (branchChanged) {
          publishRouterMatchState(router, nextBranch);
        }

        if (syncLocation) {
          updateLocation(location, nextLocation);
          if (!import.meta.env.SSR) {
            updateDefaultLocation(nextLocation);
          }
        }
      });

      // Preloads alone are complete once the destination branch is published.
      // Guards and search validation remain pending until the deepest RouteView
      // reports that it can render.
      if (!waitsForRoute) {
        finishRouterNavigation(router);
      }
    };

    // Same-branch updates only change params/search and do not need module
    // loading. Empty branches also have nothing to preload.
    if (!branchChanged || import.meta.env.SSR || nextBranch.length === 0) {
      commit();
      return;
    }

    if (preload) {
      void preload.then(commit);
    } else {
      commit();
    }
  };
  // Keep direct reactive writes to router.state.location supported. Normal
  // history navigation is resolved synchronously in syncLocation below, ahead
  // of location notifications, to avoid an extra render of the outgoing page.
  stopNavigationEffect = $renderEffect(() => {
    resolveNavigation(snapshotLocation(location), false);
  });

  const syncLocation = (url: string) => {
    resolveNavigation(parseLocation(url), true);
  };

  stopListening = history.listen(syncLocation);

  if (!import.meta.env.SSR) {
    updateDefaultLocation(location);
  }

  return router;
}
