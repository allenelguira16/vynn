import { $computed, $state, $store, batch, onDestroy, untrack } from "vynn-rewrite";
import { createOwner, disposeOwner, getOwner, runWithOwner, $renderEffect, type Owner } from "@vynn/reactivity";
import { NotReadyError } from "@vynn/reactivity/internal";
import { createRenderResourceScopeRunner, getRenderHost, getRenderOwnerResourceScope } from "@vynn/render/internal";
import { setServerResponseStatus } from "@vynn/server";

import type { RouterInstance } from "./types";

import { setRoutePath, setRouteSearch } from "./context";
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
type RouteOwner = Owner;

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
}) {
  const routeOwner = getOwner();
  if (!routeOwner) {
    throw new Error("[vynn/router]: A route must render inside a render Owner.");
  }
  setRoutePath(routeOwner, props.match.fullPath);

  const RenderRoute = () => {
    const Component = props.match.route.component;
    const hasChildren = props.match.node.children.length > 0;

    return (
      <Component>
        {hasChildren && (
          <RouteOutlet
            router={props.router}
            depth={props.depth + 1}
            parentOwner={routeOwner}
          />
        )}
      </Component>
    );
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
    return <RenderRoute />;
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
      untrack(() => syncSearchState(resolved.values));
      notifyRouteRendered(props.router, props.depth, props.match.node);

      if (import.meta.env.SSR && isNotFoundRoute(route)) {
        setServerResponseStatus(404);
      }

      setRouteSearch(routeOwner, searchState);
      return <RenderRoute />;
    }

    if (import.meta.env.SSR && isNotFoundRoute(route)) {
      setServerResponseStatus(404);
    }

    notifyRouteRendered(props.router, props.depth, props.match.node);
    return <RenderRoute />;
  };

  // Server rendering resolves the accessor inside the active resource scope.
  // On the client, use a dedicated render computation so route guards and
  // search validation remain reactive without rerunning the parent range.
  if (getRenderHost().platform === "server") return render;

  const output = $state<ReturnType<typeof render> | null>(null);
  const renderScopeId = getRenderOwnerResourceScope(routeOwner, true);
  const runInResourceScope = createRenderResourceScopeRunner(renderScopeId);
  $renderEffect(() => runInResourceScope(() => {
    try {
      output.value = render();
    } catch (cause) {
      // Pending async guards/search validators resume this render computation
      // when their resource notifies. The parent DOM range stays committed.
      if (cause instanceof NotReadyError) {
        output.value = null;
        return;
      }
      throw cause;
    }
  }));

  return () => output.value;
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
  /** Parent route Owner used to preserve nested route lifetimes. */
  parentOwner?: Owner;
}) {
  const depth = props.depth ?? 0;
  const matchState = getRouterMatchState<TContext>(props.router);
  const owner = props.parentOwner ?? getOwner();
  // Store a view factory rather than eagerly creating the destination tree.
  // The factory runs when the reactive output updates, after the router's
  // navigation batch has published the new location.
  const view = $state<(() => ReturnType<typeof RouteView> | null) | null>(null);

  let previousNode: MatchedRoute<TContext>["node"] | undefined;
  let currentViewOwner: RouteOwner | null = null;
  let hasCommitted = false;
  let disposed = false;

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

    const routeOwner = next ? createOwner(owner) : null;
    currentViewOwner = routeOwner;

    let routeView: ReturnType<typeof RouteView> | undefined;

    runWithOwner(owner, () => {
      const nextView = next && routeOwner
        ? () => {
            // Invoke the route component once in its persistent Owner. The
            // returned accessor is re-read for DOM updates without recreating
            // its guard, search resource, or nested outlet state.
            routeView ??= runWithOwner(routeOwner, () =>
              RouteView({
                router: props.router,
                match: next,
                depth,
              }),
            );
            return routeView;
          }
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
    if (currentViewOwner && !currentViewOwner.disposed) {
      disposeOwner(currentViewOwner);
    }
    currentViewOwner = null;
  });

  // Render the current branch once the listener is registered, so a branch
  // published immediately afterward cannot be missed.
  renderBranch(untrack(() => matchState.value));

  return <>{view.value?.()}</>;
}
