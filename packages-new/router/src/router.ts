import {
  $computed,
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  onDestroy,
  runWithOwner,
  untrack
} from "@vynn-new/reactivity";
import {
  Await,
  deferRenderValue,
  dynamicContent,
  dynamicContentAtHost,
  renderComponent,
  type RenderValue
} from "@vynn-next/render";
import type { MatchedRoute, RouteComponentProps, RouterInstance, RouterOptions } from "./types.js";
import { createRouter } from "./create-router.js";
import { getRouterRuntime } from "./runtime.js";
import {
  RouterProvider,
  RouteProvider,
  RouteSearchProvider
} from "./context.js";
import { finishRouterNavigation } from "./runtime.js";
import { resolveSearchValues } from "./search.js";
import { ROUTE_SEARCH_LOADER, type InternalRoute } from "./route-meta.js";
import { isRouterRedirect } from "./redirect.js";
import { resolvePath, serializeLocation } from "./path.js";
import {
  getPreparedSSRRoute,
  getRouterSSRPreparation,
  isSSRRouterRedirected,
  prepareRouterForSSR
} from "./ssr.js";

type RouterProps<TContext> = { router: RouterInstance<TContext> } | RouterOptions<TContext>;

function RouteView<TContext = undefined>(props: {
  router: RouterInstance<TContext>;
  match: MatchedRoute<TContext>;
  depth: number;
}): RenderValue {
  const route = props.match.route;
  // RouteView is invoked inside its RouteProvider Owner. Capture that stable
  // route scope because this function can return a deferred child outlet that
  // is eventually materialized by a compiler template effect.
  const routeScope = getOwner();
  if (!routeScope) {
    throw new Error("[Vynn router] RouteView must run inside an active Owner.");
  }
  // This snapshot deliberately does not track router.location. A guard belongs
  // to this route entry and is re-run only when its Owner is replaced.
  const location = untrack(() => ({
    pathname: props.router.state.location.pathname,
    search: props.router.state.location.search,
    hash: props.router.state.location.hash
  }));
  const controller = new AbortController();
  let redirectQueued = false;
  const queueRedirect = (error: unknown): boolean => {
    if (!isRouterRedirect(error)) return false;
    if (!redirectQueued) {
      redirectQueued = true;
      queueMicrotask(() => {
        if (controller.signal.aborted) return;
        const target = resolvePath(error.to, location);
        if (!import.meta.env.SSR && target.pathname.startsWith("//")) {
          window.location.replace(error.to);
        } else {
          props.router.replace(serializeLocation(target));
        }
      });
    }
    return true;
  };
  onDestroy(() => controller.abort());

  const serverPreparation = import.meta.env.SSR
    ? getRouterSSRPreparation(props.router)
    : undefined;
  const serverPrepared = serverPreparation
    ? $computed(() => serverPreparation)
    : undefined;
  const guard = !import.meta.env.SSR && route.beforeLoad
    ? $computed(async () => {
        await Promise.resolve();
        if (controller.signal.aborted) return false;
        try {
          await untrack(() => route.beforeLoad!({
            context: props.router.context,
            location,
            params: props.match.params,
            search: new URLSearchParams(location.search),
            signal: controller.signal
          }));
          return true;
        } catch (error) {
          // Redirects are router control flow, not failed async computations.
          // Resolve this guard as blocked and schedule navigation separately
          // so Await never publishes the redirect signal as an unhandled error.
          if (queueRedirect(error)) return false;
          throw error;
        }
      })
    : undefined;

  // Unlike the guard, search validation follows the current URL and re-runs
  // when only the query string changes while this route Owner is preserved.
  const routeMetadata = route as InternalRoute<TContext>;
  const searchLoader = routeMetadata[ROUTE_SEARCH_LOADER];
  const search = !import.meta.env.SSR && route.search
    ? $computed(() => resolveSearchValues(route, props.router.state.location.search))
    : !import.meta.env.SSR && searchLoader
      ? $computed(async () => {
          const query = props.router.state.location.search;
          const schema = await searchLoader();
          return resolveSearchValues({ ...route, search: schema }, query);
        })
      : undefined;

  const handleError = (error: unknown): RenderValue => {
    if (queueRedirect(error)) return null;
    finishRouterNavigation(props.router);
    throw error;
  };

  const renderRoute = (): RenderValue => {
    // These reads stay tracked by Await's child computation. PendingReadError
    // from either resource is handled by this boundary.
    let preparedRoute: ReturnType<typeof getPreparedSSRRoute> | undefined;
    if (import.meta.env.SSR) {
      const preparation = serverPrepared?.value;
      if (!preparation || preparation.redirected || isSSRRouterRedirected(props.router)) return null;
      preparedRoute = preparation.routes.get(props.match.node);
      if (preparedRoute?.error) throw preparedRoute.error;
    } else if (guard && !guard.value) {
      return null;
    }

    const searchValues = import.meta.env.SSR
      ? preparedRoute?.searchValues
      : search ? search.value : undefined;
    if (searchValues === null) return null;

    let childOutletResolved = false;
    let childOutletValue: RenderValue = null;
    const childOutlet = route.children?.length
      ? deferRenderValue((parent, before) => {
          if (!childOutletResolved) {
            childOutletResolved = true;
            childOutletValue = runWithOwner(routeScope, () => RouteOutlet({
              router: props.router,
              depth: props.depth + 1,
              host: { parent, before }
            }));
          }
          return childOutletValue;
        })
      : null;
    finishRouterNavigation(props.router, props.match.node, props.depth);
    if (searchValues !== undefined) {
      return RouteSearchProvider({
        value: searchValues,
        get children() {
          return renderComponent(
            route.component,
            { children: childOutlet } as RouteComponentProps
          );
        }
      });
    }
    return renderComponent(
      route.component,
      { children: childOutlet } as RouteComponentProps
    );
  };

  // The server router renders route components directly; it does not
  // introduce a matching Await boundary for every route. Keep synchronous
  // routes structurally identical during hydration and reserve Await for
  // routes whose guard or search validation can actually suspend.
  if (!guard && !search) {
    try {
      return renderRoute();
    } catch (error) {
      return handleError(error);
    }
  }

  return Await({
    fallback: null,
    catch: handleError,
    children: renderRoute
  });
}

export function RouteOutlet<TContext = undefined>(props: {
  router: RouterInstance<TContext>;
  depth?: number;
  host?: { parent: Node; before: Node | null };
}): RenderValue {
  const depth = props.depth ?? 0;
  const parentOwner = getOwner();
  const runtime = getRouterRuntime(props.router);
  let previousNode: object | undefined;
  let previousOwner: ReturnType<typeof createOwner> | null = null;
  let previousValue: RenderValue = null;

  const renderOutlet = (): RenderValue => {
    const branch = runtime.branch.value;
    const match = branch[depth];

    if (match?.node === previousNode) return previousValue;

    if (previousOwner && !previousOwner.disposed) disposeOwner(previousOwner);
    previousOwner = null;
    previousNode = match?.node;

    if (!match) {
      if (import.meta.env.SSR && isSSRRouterRedirected(props.router)) return null;
      if (depth === 0 && props.router.notFound) {
        const owner = createOwner(parentOwner, { identity: false });
        previousOwner = owner;
        finishRouterNavigation(props.router);
        props.router.history.onRouteRendered?.();
        return runWithOwner(owner, () => renderComponent(props.router.notFound!, {}));
      }
      if (depth === 0) {
        finishRouterNavigation(props.router);
        props.router.history.onRouteRendered?.();
      }
      return null;
    }

    // Route views must be siblings of this outlet's render-effect computation.
    // The computation reruns whenever the branch changes and disposes its own
    // child scope before execution; making the route Owner its child would
    // destroy an unchanged layout before the match identity fast path runs.
    const owner = createOwner(parentOwner, { identity: false });
    previousOwner = owner;

    previousValue = runWithOwner(owner, () => RouteProvider({
      value: { router: props.router as RouterInstance<unknown>, path: match.fullPath },
      get children() {
        return RouteView({ router: props.router, match, depth });
      }
    }));

    return previousValue;
  };
  const outlet = props.host
    ? dynamicContentAtHost(
        renderOutlet,
        props.host.parent,
        props.host.before,
        "vynn:router-outlet:" + depth
      )
    : dynamicContent(renderOutlet, "vynn:router-outlet:" + depth);

  if (parentOwner) getOwnerCleanups(parentOwner).push(() => {
    if (previousOwner && !previousOwner.disposed) disposeOwner(previousOwner);
  });
  return outlet;
}

export function Router<TContext = undefined>(props: RouterProps<TContext>): RenderValue {
  const ownsRouter = !("router" in props);
  const router = ownsRouter ? createRouter(props) : props.router;
  if (ownsRouter) onDestroy(() => router.dispose());
  if (import.meta.env.SSR) prepareRouterForSSR(router);

  const parent = getOwner();
  if (!parent) throw new Error("[Vynn router] Router must be rendered inside a VRE2 owner.");
  const owner = createOwner(parent, { identity: false });

  try {
    const rendered = runWithOwner(owner, () => RouterProvider({
      value: router as RouterInstance<unknown>,
      get children() {
        return RouteOutlet({ router });
      }
    }));
    getOwnerCleanups(parent).push(() => {
      if (!owner.disposed) disposeOwner(owner);
    });
    return rendered;
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }
}
