import {
  createOwner,
  getOwner,
  getOwnerContext,
  runWithOwner,
  setOwnerContext,
  untrack,
  type Owner
} from "@vynn-new/reactivity";
import type { AsyncSSRChunkSource, SSRStreamChunk } from "../ssr/async.js";
import { renderValueToAsyncChunks } from "../ssr/async.js";
import { runWithAsyncOwner } from "../request/owner-context.js";

export interface ContextProviderProps<T> {
  readonly value: T;
  readonly children?: AsyncSSRChunkSource | PromiseLike<AsyncSSRChunkSource>;
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}

function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function";
}

function isIterable<T>(value: unknown): value is Iterable<T> {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function";
}

function bindAsyncIterable<T>(source: AsyncIterable<T>, owner: Owner): AsyncIterable<T> {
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
        },
      };
    }
  };
}

function bindIterable<T>(source: Iterable<T>, owner: Owner): Iterable<T> {
  return {
    [Symbol.iterator](): Iterator<T> {
      const iterator = runWithAsyncOwner(owner, () => source[Symbol.iterator]());
      return {
        next(value?: unknown): IteratorResult<T> {
          return runWithAsyncOwner(owner, () => iterator.next(value as never));
        },
        return(value?: unknown): IteratorResult<T> {
          if (!iterator.return) return { done: true, value: value as T };
          return runWithAsyncOwner(owner, () => iterator.return!(value as never));
        },
        throw(error?: unknown): IteratorResult<T> {
          if (!iterator.throw) throw error;
          return runWithAsyncOwner(owner, () => iterator.throw!(error));
        },
      };
    }
  };
}

/**
 * SSR counterpart of createContext(). Each Provider gets a scoped Owner, and
 * every deferred iterator re-enters it across pulls/awaits. Promise children
 * are normalized into a stream instead of suspending the Provider's own
 * computed value before an enclosing Await can observe the pending work.
 */
export function createContext<T>() {
  const id = Symbol("vynn.context");

  function Provider(props: ContextProviderProps<T>): AsyncSSRChunkSource {
    const parent = getOwner();
    if (!parent) {
      throw new Error("[Vynn] Context Provider requires an active SSR render scope.");
    }

    const scope = createOwner(parent, { identity: false });
    const value = runWithOwner(scope, () => {
      setOwnerContext(id, { value: untrack(() => props.value) });
      return props.children ?? null;
    });

    if (value == null) return value;

    if (isPromiseLike<AsyncSSRChunkSource>(value)) {
      const source: AsyncIterable<SSRStreamChunk> = (async function* () {
        const resolved = await runWithAsyncOwner(scope, () => Promise.resolve(value));
        yield* renderValueToAsyncChunks(
          resolved,
          operation => runWithAsyncOwner(scope, operation)
        );
      })();
      return bindAsyncIterable(source, scope);
    }

    if (isAsyncIterable<SSRStreamChunk>(value)) return bindAsyncIterable(value, scope);
    if (isIterable<string>(value)) return bindIterable(value, scope);
    return value;
  }

  function useContext(): T {
    const entry = getOwnerContext<{ value: T }>(id);
    if (entry === undefined) {
      throw new Error("Context used without wrapping it in its Provider");
    }
    return entry.value;
  }

  return [Provider, useContext] as const;
}
