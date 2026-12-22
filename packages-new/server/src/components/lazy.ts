import {
  createOwner,
  getOwner,
  node,
  PendingReadError
} from "@vynn-new/reactivity";
import type { AsyncSSRChunkSource, SSRStreamChunk } from "../ssr/async.js";
import { renderValueToAsyncChunks } from "../ssr/async.js";
import { runWithAsyncOwner } from "../request/owner-context.js";
import { registerSsrModule } from "../ssr/modules.js";

type AnyComponent = (props: any) => AsyncSSRChunkSource;
type ComponentExport<M extends Record<string, unknown>, K extends keyof M> =
  M[K] extends AnyComponent ? M[K] : never;

function bindOwnerIterator<T>(
  source: AsyncIterable<T>,
  owner: ReturnType<typeof createOwner>
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const iterator = runWithAsyncOwner(owner, () => source[Symbol.asyncIterator]());
      return {
        next(value?: unknown): Promise<IteratorResult<T>> {
          return runWithAsyncOwner(owner, () => Promise.resolve(iterator.next(value as never)));
        },
        return(value?: unknown): Promise<IteratorResult<T>> {
          if (!iterator.return) return Promise.resolve({ done: true, value: value as T });
          return runWithAsyncOwner(owner, () => Promise.resolve(iterator.return!(value as never)));
        },
        throw(error?: unknown): Promise<IteratorResult<T>> {
          if (!iterator.throw) return Promise.reject(error);
          return runWithAsyncOwner(owner, () => Promise.resolve(iterator.throw!(error)));
        }
      };
    }
  };
}

/** Server counterpart of lazy(); preserves the client declaration's API. */
export function lazy<M extends Record<string, unknown>, K extends keyof M>(
  loader: () => Promise<M>,
  namedExport: K,
  moduleId?: string
): ComponentExport<M, K>;
export function lazy<M extends Record<string, unknown> & { default: AnyComponent }>(
  loader: () => Promise<M>,
  namedExport?: undefined,
  moduleId?: string
): M["default"];
export function lazy<
  M extends Record<string, unknown>,
  K extends keyof M = "default" & keyof M
>(
  loader: () => Promise<M>,
  namedExport = "default" as K,
  moduleId?: string
): ComponentExport<M, K> {
  type Component = ComponentExport<M, K>;
  let resolvedComponent: Component | undefined;
  let componentPromise: Promise<Component> | undefined;

  const loadComponent = (): Promise<Component> => {
    if (resolvedComponent) return Promise.resolve(resolvedComponent);
    if (!componentPromise) {
      componentPromise = Promise.resolve()
        .then(loader)
        .then(module => {
          const component = module[namedExport] as Component | undefined;
          if (typeof component !== "function") {
            throw new Error(
              '[Vynn] lazy() export "' + String(namedExport) + '" is not a component.'
            );
          }
          resolvedComponent = component;
          return component;
        })
        .catch(error => {
          componentPromise = undefined;
          throw error;
        });
    }
    return componentPromise;
  };

  const LazyComponent = function LazyComponent(
    props: Parameters<Component>[0]
  ): AsyncIterable<SSRStreamChunk> {
    const parent = getOwner();
    if (!parent) throw new Error("[Vynn] lazy() requires an active render scope.");

    const owner = createOwner(parent);
    const id = owner.identityID;
    const componentSource = node();
    registerSsrModule(moduleId);

    const source: AsyncIterable<SSRStreamChunk> = {
      [Symbol.asyncIterator](): AsyncIterator<SSRStreamChunk> {
        const generator = runWithAsyncOwner(owner, () => (async function* () {
          yield "<!--vynn:lazy:" + id + "-->";
          let Loaded: Component;

          while (true) {
            try {
              Loaded = runWithAsyncOwner(owner, () => {
                if (resolvedComponent) return resolvedComponent;
                throw new PendingReadError(loadComponent(), componentSource);
              });
              break;
            } catch (error) {
              if (!(error instanceof PendingReadError)) throw error;
              // An enclosing Await owns pending UI. Without it, root SSR waits
              // for the import and retries the same cached module load.
              if (error.boundary) throw error;
              await error.promise;
            }
          }

          const child = runWithAsyncOwner(owner, () => Loaded(props));
          yield* renderValueToAsyncChunks(
            child,
            operation => runWithAsyncOwner(owner, operation)
          );
          yield "<!--/vynn:lazy:" + id + "-->";
        })());

        return {
          next(value?: unknown): Promise<IteratorResult<SSRStreamChunk>> {
            return runWithAsyncOwner(owner, () => Promise.resolve(generator.next(value as never)));
          },
          return(value?: unknown): Promise<IteratorResult<SSRStreamChunk>> {
            if (!generator.return) return Promise.resolve({ done: true, value: value as SSRStreamChunk });
            return runWithAsyncOwner(owner, () => Promise.resolve(generator.return!(value as never)));
          },
          throw(error?: unknown): Promise<IteratorResult<SSRStreamChunk>> {
            if (!generator.throw) return Promise.reject(error);
            return runWithAsyncOwner(owner, () => Promise.resolve(generator.throw!(error)));
          }
        };
      }
    };

    return bindOwnerIterator(source, owner);
  };

  Object.defineProperty(LazyComponent, "preload", {
    value: () => resolvedComponent ? undefined : loadComponent()
  });
  return LazyComponent as ComponentExport<M, K>;
}
