import { $state, $store, type State } from "@vynn-new/reactivity";
import type {
  Location,
  MatchedRoute,
  RouterInstance,
  RouterNavigationState
} from "./types.js";

export type RouterRuntime<TContext = undefined> = {
  readonly branch: State<readonly MatchedRoute<TContext>[]>;
  readonly ready: State<boolean>;
  revision: number;
  disposed: boolean;
  stopListening: () => void;
};

const runtimes = new WeakMap<object, RouterRuntime<unknown>>();

export function attachRouterRuntime<TContext>(
  router: object,
  branch: readonly MatchedRoute<TContext>[],
  stopListening: () => void
): RouterRuntime<TContext> {
  const runtime: RouterRuntime<TContext> = {
    branch: $state<readonly MatchedRoute<TContext>[]>(branch),
    ready: $state(true),
    revision: 0,
    disposed: false,
    stopListening
  };
  runtimes.set(router, runtime as unknown as RouterRuntime<unknown>);
  return runtime;
}

export function getRouterRuntime<TContext>(
  router: RouterInstance<TContext>
): RouterRuntime<TContext> {
  const runtime = runtimes.get(router);
  if (!runtime) throw new Error("[Vynn router] Router runtime is not initialized.");
  return runtime as unknown as RouterRuntime<TContext>;
}

export function finishRouterNavigation<TContext>(
  router: RouterInstance<TContext>,
  routeNode?: object,
  depth?: number
): void {
  const runtime = getRouterRuntime(router);
  if (routeNode && depth !== undefined) {
    const branch = runtime.branch.value;
    if (branch[depth]?.node !== routeNode || depth !== branch.length - 1) return;
  }
  router.state.navigation.status = "idle";
  router.state.navigation.location = null;
  if (routeNode && depth !== undefined) router.history.onRouteRendered?.();
}

export function createLocationState(location: Location): Location {
  return $store<Location>({ ...location });
}

export function createNavigationState(): RouterNavigationState {
  return $store<RouterNavigationState>({ status: "idle", location: null });
}
