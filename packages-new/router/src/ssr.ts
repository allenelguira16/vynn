import {
  getOwner,
  getSSRRequestSignal,
  registerSSRPreflight,
  setSSRResponseHeader,
  setSSRResponseStatus,
  type Owner
} from "@vynn-new/reactivity";
import type { RouterInstance, MatchedRoute } from "./types.js";
import { getRouterRuntime } from "./runtime.js";
import { resolveSearchValues, SearchValidationError } from "./search.js";
import { ROUTE_SEARCH_LOADER, NOT_FOUND_ROUTE, type InternalRoute } from "./route-meta.js";
import { isRouterRedirect } from "./redirect.js";

export type PreparedSSRRoute = {
  readonly searchValues?: Record<string, unknown>;
  readonly error?: unknown;
};

export type PreparedSSRRouter = {
  readonly routes: ReadonlyMap<object, PreparedSSRRoute>;
  readonly redirected: boolean;
};

type Preloadable = { preload?: () => Promise<unknown> | undefined };

const preparations = new WeakMap<object, Promise<PreparedSSRRouter>>();
const resolvedPreparations = new WeakMap<object, PreparedSSRRouter>();

function getRedirectMetadata(
  error: unknown
): { status: number; location: string } | undefined {
  if (isRouterRedirect(error)) {
    return { status: error.status, location: error.to };
  }
  if (typeof error !== "object" || error === null) return undefined;

  // SSR modules can be evaluated in a different Vite context, so neither
  // Response nor RouterRedirectSignal instance identity is a reliable test.
  const candidate = error as {
    name?: unknown;
    to?: unknown;
    status?: unknown;
    headers?: { get?: (name: string) => string | null };
  };
  const status = candidate.status;
  const allowedStatus =
    status === 301 || status === 302 || status === 303 || status === 307 || status === 308;

  if (
    candidate.name === "RouterRedirectSignal" &&
    typeof candidate.to === "string" &&
    allowedStatus
  ) {
    return { status, location: candidate.to };
  }

  const location = candidate.headers?.get?.("location");
  if (allowedStatus && typeof location === "string" && location.length > 0) {
    return { status, location };
  }
  return undefined;
}

async function prepareRouteBranch<TContext>(
  router: RouterInstance<TContext>,
  branch: readonly MatchedRoute<TContext>[],
  owner: Owner
): Promise<PreparedSSRRouter> {
  const prepared = new Map<object, PreparedSSRRoute>();
  const requestSignal = getSSRRequestSignal(owner);
  const signal = requestSignal ?? new AbortController().signal;

  if (branch.length === 0) {
      setSSRResponseStatus(404, owner);
      return { routes: prepared, redirected: false };
    }

    // Load every selected route component before running guards. File routes
    // share one module promise, so component, guard, and schema exports only load once.
    for (const match of branch) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException("The request was aborted.", "AbortError");
      }
      const preload = (match.route.component as Preloadable).preload;
      if (typeof preload === "function") {
        try {
          await preload();
        } catch (error) {
          prepared.set(match.node, { error });
          return { routes: prepared, redirected: false };
        }
      }
    }

    // Run guards outer-to-inner. Search schemas are resolved in the same route
    // order so a failing parent prevents child guards from running.
    for (const match of branch) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException("The request was aborted.", "AbortError");
      }

      const route = match.route;
      const metadata = route as InternalRoute<TContext>;
      let searchValues: Record<string, unknown> | undefined;

      try {
        if (route.beforeLoad) {
          await route.beforeLoad({
            context: router.context,
            location: { ...router.state.location },
            params: match.params,
            search: new URLSearchParams(router.state.location.search),
            signal
          });
        }

        let schema = route.search;
        if (!schema && metadata[ROUTE_SEARCH_LOADER]) {
          schema = await metadata[ROUTE_SEARCH_LOADER]();
        }
        if (schema) {
          const searchRoute = route.search ? route : { ...route, search: schema };
          searchValues = await resolveSearchValues(searchRoute, router.state.location.search) as Record<string, unknown>;
        }
      } catch (error) {
        const redirect = getRedirectMetadata(error);
        if (redirect) {
          setSSRResponseStatus(redirect.status, owner);
          setSSRResponseHeader("location", redirect.location, owner);
          return { routes: prepared, redirected: true };
        }
        if (error instanceof SearchValidationError) {
          setSSRResponseStatus(400, owner);
        }
        prepared.set(match.node, { error });
        return { routes: prepared, redirected: false };
      }

      prepared.set(match.node, {
        ...(searchValues !== undefined ? { searchValues } : {})
      });
      if (metadata[NOT_FOUND_ROUTE]) setSSRResponseStatus(404, owner);
    }

  return { routes: prepared, redirected: false };
}

/** Prepares the initial server route before the streaming shell can be committed. */
export function prepareRouterForSSR<TContext>(
  router: RouterInstance<TContext>,
  owner: Owner | null = getOwner()
): Promise<PreparedSSRRouter> {
  if (!owner) throw new Error("[Vynn router] SSR preparation requires an active Owner.");
  const existing = preparations.get(router);
  if (existing) return existing;

  const branch = getRouterRuntime(router).branch.value;
  const preparation = prepareRouteBranch(router, branch, owner).then(result => {
    resolvedPreparations.set(router, result);
    return result;
  });
  preparations.set(router, preparation);
  registerSSRPreflight(preparation, owner);
  return preparation;
}

export function getRouterSSRPreparation<TContext>(
  router: RouterInstance<TContext>
): Promise<PreparedSSRRouter> | undefined {
  return preparations.get(router);
}

export function getPreparedSSRRoute<TContext>(
  router: RouterInstance<TContext>,
  node: object
): PreparedSSRRoute | undefined {
  return resolvedPreparations.get(router)?.routes.get(node);
}

export function isSSRRouterRedirected<TContext>(router: RouterInstance<TContext>): boolean {
  return resolvedPreparations.get(router)?.redirected ?? false;
}
