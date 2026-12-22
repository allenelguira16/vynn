import { createOwner, getOwner } from "@vynn-new/reactivity";
import type { AsyncSSRChunkSource, SSRStreamChunk } from "../ssr/async.js";
import { renderValueToAsyncChunks } from "../ssr/async.js";
import { serializeAttributeValue } from "../ssr/serialize.js";
import { runWithAsyncOwner } from "../request/owner-context.js";
import { isSSRPortalTarget, registerSSRPortal, type SSRPortalTarget } from "../ssr/portal-target.js";
import { PORTAL_BOOTSTRAP_MARKER } from "../ssr/portal-bootstrap.js";

export interface PortalServerProps {
  readonly mount: SSRPortalTarget | Element;
  readonly children?: AsyncSSRChunkSource;
}

function bindOwnerIterator<T>(source: AsyncIterable<T>, owner: ReturnType<typeof createOwner>): AsyncIterable<T> {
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

/** Streaming SSR counterpart of Portal, using a template transport range. */
export function Portal(props: PortalServerProps): AsyncIterable<SSRStreamChunk> {
  const parent = getOwner();
  if (!parent) throw new Error("[Vynn] Portal must be rendered inside an active render scope.");
  if (!isSSRPortalTarget(props.mount)) {
    throw new TypeError("[Vynn] SSR Portal mount must reference an element rendered in the same app tree.");
  }

  const emitBootstrap = registerSSRPortal();
  const owner = createOwner(parent);
  const id = owner.identityID;
  const sourceStart = "vynn:portal-source:" + id;
  const targetStart = "vynn:portal-content:" + id;

  const source: AsyncIterable<SSRStreamChunk> = {
    [Symbol.asyncIterator](): AsyncIterator<SSRStreamChunk> {
      const generator = runWithAsyncOwner(owner, () => (async function* () {
        if (emitBootstrap) yield PORTAL_BOOTSTRAP_MARKER;
        yield "<!--" + sourceStart + "--><!--/" + sourceStart + "-->";
        yield "<template" + serializeAttributeValue("data-vynn-portal", props.mount.id) + ">";
        yield "<!--" + targetStart + "-->";
        const children = runWithAsyncOwner(owner, () => props.children ?? null);
        yield* renderValueToAsyncChunks(children, operation => runWithAsyncOwner(owner, operation));
        yield "<!--/" + targetStart + "--></template>";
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
}
