import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  onDestroy,
  runWithOwner
} from "@vynn-new/reactivity";
import {
  getAsyncBoundaryScheduler,
  renderValueToAsyncChunks,
  withAsyncBoundaryScheduler,
  SSR_ROUTER_PREFLIGHT,
  type AsyncBoundaryScheduler,
  type AsyncSSRChunkSource,
  type SSRStreamChunk
} from "@vynn-next/server";
import type { MatchedRoute, RouterInstance, RouterOptions } from "./types.js";
import { createRouter } from "./create-router.js";
import { getRouterRuntime } from "./runtime.js";
import {
  RouterProvider,
  RouteProvider,
  RouteSearchProvider
} from "./context.js";
import {
  getPreparedSSRRoute,
  prepareRouterForSSR,
  type PreparedSSRRouter
} from "./ssr.js";

type RouterServerProps<TContext> =
  | { readonly router: RouterInstance<TContext> }
  | RouterOptions<TContext>;

function runInSSRScope<T>(
  owner: NonNullable<ReturnType<typeof getOwner>>,
  scheduler: AsyncBoundaryScheduler | null,
  operation: () => T
): T {
  const scoped = () => runWithOwner(owner, operation);
  return scheduler ? withAsyncBoundaryScheduler(scheduler, scoped) : scoped();
}

/**
 * Server route components receive the next matched route as an async child
 * source. The server serializer understands async sources nested inside SSR
 * elements, so layouts keep their ordinary children composition and Await
 * boundaries can still stream patches through the shared scheduler.
 */
function renderRouteBranch<TContext>(
  router: RouterInstance<TContext>,
  branch: readonly MatchedRoute<TContext>[],
  depth: number,
  parentOwner: NonNullable<ReturnType<typeof getOwner>>,
  scheduler: AsyncBoundaryScheduler | null
): AsyncSSRChunkSource {
  const match = branch[depth];
  if (!match) return null;

  const owner = createOwner(parentOwner, { identity: false });
  const rendered = runWithOwner(owner, () => RouteProvider({
    value: {
      router: router as RouterInstance<unknown>,
      path: match.fullPath
    },
    get children() {
      const routeScope = getOwner() ?? owner;
      const prepared = getPreparedSSRRoute(router, match.node);
      if (prepared?.error) throw prepared.error;

      const childOutlet = match.route.children?.length
        ? renderRouteBranch(router, branch, depth + 1, routeScope, scheduler)
        : null;

      const componentSource = runInSSRScope(
        routeScope,
        scheduler,
        () => match.route.component({
          children: childOutlet as never
        }) as unknown as AsyncSSRChunkSource
      );

      if (prepared?.searchValues !== undefined) {
        return runInSSRScope(
          routeScope,
          scheduler,
          () => RouteSearchProvider({
            value: prepared.searchValues!,
            children: componentSource as never
          }) as unknown as AsyncSSRChunkSource
        ) as never;
      }
      return componentSource as never;
    }
  }) as unknown as AsyncSSRChunkSource);

  return (async function* (): AsyncGenerator<SSRStreamChunk> {
    yield "<!--vynn:router-outlet:" + depth + "-->";
    yield* renderValueToAsyncChunks(
      rendered,
      operation => runInSSRScope(owner, scheduler, operation)
    );
    yield "<!--/vynn:router-outlet:" + depth + "-->";
  })();
}

/** Server-only route outlet. It renders the selected route branch without DOM nodes. */
export function RouteOutlet<TContext = undefined>(props: {
  readonly router: RouterInstance<TContext>;
  readonly depth?: number;
}): AsyncSSRChunkSource {
  const owner = getOwner();
  if (!owner) throw new Error("[Vynn router] RouteOutlet requires an active server render scope.");
  return renderRouteBranch(
    props.router,
    getRouterRuntime(props.router).branch.value,
    props.depth ?? 0,
    owner,
    getAsyncBoundaryScheduler()
  );
}

/** Server Router counterpart selected by the Vite SSR import resolver. */
export function Router<TContext = undefined>(
  props: RouterServerProps<TContext>
): AsyncIterable<SSRStreamChunk> {
  const ownsRouter = !("router" in props);
  const parent = getOwner();
  if (!parent) throw new Error("[Vynn router] Router must be rendered inside a VRE2 owner.");

  const owner = createOwner(parent, { identity: false });
  const router = ownsRouter ? createRouter(props) : props.router;
  const scheduler = getAsyncBoundaryScheduler();

  if (ownsRouter) {
    runWithOwner(owner, () => onDestroy(() => router.dispose()));
  }

  const preparation = runWithOwner(owner, () => prepareRouterForSSR(router, owner));
  const source: AsyncIterable<SSRStreamChunk> = (async function* () {
    // Let renderToServer know Router has been constructed and its preflight
    // is registered before it waits for response metadata.
    yield SSR_ROUTER_PREFLIGHT;

    const prepared: PreparedSSRRouter = await preparation;
    if (prepared.redirected) return;

    const renderOwner = getOwner() ?? owner;
    const branch = getRouterRuntime(router).branch.value;
    const content: AsyncSSRChunkSource = branch.length > 0
      ? renderRouteBranch(router, branch, 0, renderOwner, scheduler)
      : router.notFound
        ? (async function* (): AsyncGenerator<SSRStreamChunk> {
            yield "<!--vynn:router-outlet:0-->";
            const notFound = runInSSRScope(
              renderOwner,
              scheduler,
              () => router.notFound!({}) as unknown as AsyncSSRChunkSource
            );
            yield* renderValueToAsyncChunks(
              notFound,
              operation => runInSSRScope(renderOwner, scheduler, operation)
            );
            yield "<!--/vynn:router-outlet:0-->";
          })()
        : null;

    yield* renderValueToAsyncChunks(
      content,
      operation => runInSSRScope(renderOwner, scheduler, operation)
    );
  })();

  const rendered = runWithOwner(owner, () => RouterProvider({
    value: router as RouterInstance<unknown>,
    children: source as never
  }) as unknown as AsyncSSRChunkSource);

  getOwnerCleanups(parent).push(() => {
    if (!owner.disposed) disposeOwner(owner);
  });

  return rendered as AsyncIterable<SSRStreamChunk>;
}
