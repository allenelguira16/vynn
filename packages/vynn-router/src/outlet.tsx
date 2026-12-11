import { $computed, $state, $store, batch, disposeOwner, getOwner, onDestroy, runWithOwner, untrack } from "vynn";
import { setServerResponseStatus } from "vynn/internal/server-response";

import type { RouterInstance } from "./types";

import { RoutePathProvider, RouteSearchProvider } from "./context";
import {
  beginRouterNavigation,
  finishRouterNavigation,
  getRouterMatchState,
  subscribeRouterMatchState,
} from "./router-state";
import { getRouteParams } from "./path";
import { commitClientRedirect, isClientRedirect } from "./redirect";
import type { MatchedRoute } from "./matcher";
import { hasRouteSearchSchema, isNotFoundRoute } from "./route-meta";
import { resolveSearchValues, SearchValidationError } from "./search";

export { findMatch } from "./matcher";

type RouteGuardResult =
  | { type: "allowed" }
  | { type: "redirect"; signal: unknown; revision: number };

/**
 * Owns one committed route component. Child outlets read the router's already
 * resolved branch at the next depth, so this route owner survives child
 * navigation and no outlet performs its own route matching.
 */
type RouteOwner = NonNullable<ReturnType<typeof getOwner>>;

function notifyRouteRendered<TContext>(
  router: RouterInstance<TContext>,
  depth: number,
  routeNode: MatchedRoute<TContext>["node"],
): void {
  const branch = getRouterMatchState<TContext>(router).value;
  if (
    branch.length > 0 &&
    depth === branch.length - 1 &&
    branch[depth]?.node === routeNode
  ) {
    finishRouterNavigation(router, routeNode, depth);
    router.history.onRouteRendered?.();
  }
}

function RouteView<TContext>(props: {
  router: RouterInstance<TContext>;
  match: MatchedRoute<TContext>;
  depth: number;
  onOwner(owner: RouteOwner): void;
}) {
  const routeOwner = getOwner();
  if (routeOwner) props.onOwner(routeOwner);

  let renderedRoute: ReturnType<MatchedRoute<TContext>["route"]["component"]> | null = null;
  let hasRenderedRoute = false;
  let renderedSearchProvider: ReturnType<typeof RouteSearchProvider> | null = null;

  const renderRoute = () => {
    // Keep this as a plain helper, not an uppercase JSX component. The
    // component compiler wraps uppercase component declarations in $cmpnt,
    // which would allocate a new Owner every time the parent retries this
    // accessor. The route subtree itself is created exactly once here.
    if (!hasRenderedRoute) {
      const Component = props.match.route.component;
      const hasChildren = props.match.node.children.length > 0;

      if (hasChildren) {
        renderedRoute = (
          <Component>
            <RouteOutlet
              router={props.router}
              depth={props.depth + 1}
            />
          </Component>
        );
      } else {
        renderedRoute = <Component />;
      }
      hasRenderedRoute = true;
    }

    return renderedRoute;
  };

  const route = props.match.route;
  const beforeLoad = route.beforeLoad;
  const hasSearchSchema = hasRouteSearchSchema(route);

  // Initial URLs can enter the outlet without passing through history
  // navigation, so a route guard/schema must be able to start pending state.
  const navigationIsIdle = untrack(
    () => props.router.state.navigation.status === "idle",
  );
  if ((beforeLoad || hasSearchSchema) && navigationIsIdle) {
    beginRouterNavigation(props.router, props.router.state.location);
  }

  if (!beforeLoad && !hasSearchSchema) {
    if (import.meta.env.SSR && isNotFoundRoute(route)) {
      setServerResponseStatus(404);
    }
    notifyRouteRendered(props.router, props.depth, props.match.node);
    return renderRoute();
  }

  const searchState = hasSearchSchema
    ? $store<Record<string, unknown>>(Object.create(null) as Record<string, unknown>)
    : undefined;

  let searchRevision = 0;
  const parsedSearch = hasSearchSchema
    ? $computed<{ values: Record<string, unknown> } | null>(() => {
        const revision = ++searchRevision;
        const search = props.router.state.location.search;

        try {
          const resolved = resolveSearchValues(route, search);
          if (
            resolved !== null &&
            (typeof resolved === "object" || typeof resolved === "function") &&
            typeof (resolved as PromiseLike<unknown>).then === "function"
          ) {
            return Promise.resolve(resolved).then(
              (values) => revision === searchRevision ? { values } : null,
              (error: unknown) => {
                if (revision !== searchRevision) return null;
                throw error;
              },
            );
          }

          return revision === searchRevision ? { values: resolved as Record<string, unknown> } : null;
        } catch (error) {
          if (revision !== searchRevision) return null;
          finishRouterNavigation(props.router, props.match.node, props.depth);
          throw error;
        }
      })
    : undefined;

  let guardRevision = 0;
  let activeController: AbortController | undefined;
  let scheduledRedirect: unknown;

  onDestroy(() => activeController?.abort());

  const allowed = beforeLoad
    ? $computed<RouteGuardResult>(async (): Promise<RouteGuardResult> => {
        const revision = ++guardRevision;
        activeController?.abort();

        const activeLocation = props.router.state.location;
        const location = untrack(() => ({
          pathname: activeLocation.pathname,
          search: activeLocation.search,
          hash: activeLocation.hash,
        }));
        const controller = new AbortController();
        activeController = controller;

        try {
          // Guards run outside the resource's synchronous tracking pass. Reactive
          // reads inside a guard do not become navigation dependencies.
          await Promise.resolve();

          if (controller.signal.aborted) {
            return { type: "allowed" };
          }

          await untrack(() =>
            beforeLoad({
              context: props.router.context,
              location,
              params: getRouteParams(props.match.fullPath, location),
              search: new URLSearchParams(location.search),
              signal: controller.signal,
            }),
          );

          return { type: "allowed" };
        } catch (error) {
          if (controller.signal.aborted) {
            return { type: "allowed" };
          }

          if (isClientRedirect(error)) {
            return {
              type: "redirect",
              signal: error,
              revision,
            };
          }

          finishRouterNavigation(props.router);
          throw error;
        }
      })
    : undefined;

  const syncSearchState = (next: Record<string, unknown>) => {
    if (!searchState) return;

    batch(() => {
      for (const key of Object.keys(searchState)) {
        if (!Object.prototype.hasOwnProperty.call(next, key)) {
          delete searchState[key];
        }
      }

      for (const [key, value] of Object.entries(next)) {
        searchState[key] = value;
      }
    });
  };

  const render = () => {
    // Keep the guard decision out of an enclosing page Await boundary.
    const result = allowed
      ? runWithOwner(null, () => allowed.value)
      : ({ type: "allowed" } as const);

    if (result.type === "redirect" && isClientRedirect(result.signal)) {
      if (scheduledRedirect !== result.signal) {
        scheduledRedirect = result.signal;
        commitClientRedirect(
          result.signal,
          () => guardRevision === result.revision && !activeController?.signal.aborted,
          props.router.state.location,
        );
      }

      return null;
    }

    scheduledRedirect = undefined;
    if (result.type !== "allowed") return null;

    if (parsedSearch && searchState) {
      let resolved: { values: Record<string, unknown> } | null;

      try {
        resolved = runWithOwner(null, () => parsedSearch.value);
      } catch (error) {
        finishRouterNavigation(props.router, props.match.node, props.depth);
        if (import.meta.env.SSR && error instanceof SearchValidationError) {
          setServerResponseStatus(400);
        }
        throw error;
      }

      if (!resolved) return null;
      syncSearchState(resolved.values);
      notifyRouteRendered(props.router, props.depth, props.match.node);

      if (import.meta.env.SSR && isNotFoundRoute(route)) {
        setServerResponseStatus(404);
      }

      // Keep the Provider Owner stable with the memoized route component.
      // render() can rerun when router state changes, but the route subtree is
      // intentionally reused; recreating its Provider would strand that tree
      // under the first Provider Owner while later renders create another one.
      renderedSearchProvider ??= (
        <RouteSearchProvider value={searchState}>
          {renderRoute()}
        </RouteSearchProvider>
      );

      return renderedSearchProvider;
    }

    if (import.meta.env.SSR && isNotFoundRoute(route)) {
      setServerResponseStatus(404);
    }

    notifyRouteRendered(props.router, props.depth, props.match.node);
    return renderRoute();
  };

  // Establish the RouteView Owner before reading async guard or search
  // resources. If render() is evaluated here, a pending value throws while
  // the component is still being constructed; the parent then retries the
  // whole RouteView and recreates its guard/schema computation. Returning a
  // deferred accessor lets $insert own the retry while retaining this Owner.
  return () => render();
}

/**
 * Renders one depth of the router's committed match branch.
 *
 * The router owns matching, cancellation, and lazy preloading. This component
 * only reconciles the route at its depth and preserves its owner when deeper
 * matches change.
 */
export function RouteOutlet<TContext = undefined>(props: {
  router: RouterInstance<TContext>;
  depth?: number;
}) {
  const depth = props.depth ?? 0;
  const matchState = getRouterMatchState<TContext>(props.router);
  const owner = getOwner();
  // Store a view factory rather than eagerly creating the destination tree.
  // The factory runs when the reactive output updates, after the router's
  // navigation batch has published the new location.
  const view = $state<(() => ReturnType<typeof RouteView> | null) | null>(null);

  let previousNode: MatchedRoute<TContext>["node"] | undefined;
  let currentViewOwner: RouteOwner | null = null;
  let hasCommitted = false;
  let disposed = false;

  // The view factory changes only when the matched route node changes. Keep
  // its rendered tree stable across render-effect retries (for example while
  // a route guard is pending), otherwise each retry creates a fresh RouteView
  // Owner and a new async guard computation.
  let resolvedViewFactory: typeof view.value;
  let resolvedView: ReturnType<typeof RouteView> | null = null;
  let hasResolvedView = false;

  const renderView = (): ReturnType<typeof RouteView> | null => {
    const factory = view.value;

    if (!hasResolvedView || factory !== resolvedViewFactory) {
      resolvedViewFactory = factory;
      resolvedView = factory?.() ?? null;
      hasResolvedView = true;
    }

    return resolvedView;
  };

  const renderBranch = (branch: readonly MatchedRoute<TContext>[]) => {
    const next = branch[depth];

    if (hasCommitted && previousNode === next?.node) {
      return;
    }

    if (disposed) return;

    // DOM removal is observed asynchronously by Vynn. Dispose the outgoing
    // route owner now so its reactive effects cannot run against the new URL
    // before the MutationObserver performs the eventual DOM cleanup.
    if (currentViewOwner && !currentViewOwner.disposed) {
      disposeOwner(currentViewOwner);
    }
    currentViewOwner = null;

    runWithOwner(owner, () => {
      const nextView = next
        ? () => (
            <RoutePathProvider value={next.fullPath}>
              <RouteView
                router={props.router}
                match={next}
                depth={depth}
                onOwner={(routeOwner) => {
                  currentViewOwner = routeOwner;
                }}
              />
            </RoutePathProvider>
          )
        : () => {
            if (import.meta.env.SSR) {
              setServerResponseStatus(404);
            }

            const NotFound = props.router.notFound;
            finishRouterNavigation(props.router);
            props.router.history.onRouteRendered?.();
            return NotFound ? <NotFound /> : null;
          };

      previousNode = next?.node;
      hasCommitted = true;
      view.value = nextView;
    });
  };

  const unsubscribe = subscribeRouterMatchState(props.router, renderBranch);

  onDestroy(() => {
    disposed = true;
    unsubscribe();
  });

  // Render the current branch once the listener is registered, so a branch
  // published immediately afterward cannot be missed.
  renderBranch(untrack(() => matchState.value));

  return <>{renderView()}</>;
}
