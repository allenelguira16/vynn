import { getOwner, runWithOwner } from "@vynn-new/reactivity";
import type { AsyncSSRChunkSource, SSRStreamChunk } from "../ssr/async.js";
import { renderToAsyncString, renderValueToAsyncChunks } from "../ssr/async.js";
import {
  getSSRExceptionBoundary,
  withSSRExceptionBoundary,
  type SSRExceptionBoundary
} from "../ssr/error-boundary.js";

export interface CatchServerScope {
  readonly error: unknown;
  readonly reset: () => void;
}

export interface CatchServerProps {
  readonly children?: AsyncSSRChunkSource | (() => AsyncSSRChunkSource);
  readonly fallback?: AsyncSSRChunkSource | ((scope: CatchServerScope) => AsyncSSRChunkSource);
}

function serializeCatchErrorMarker(error: unknown): string {
  let name = "Error";
  let message: string;

  if (error instanceof Error) {
    name = error.name || name;
    message = error.message;
  } else {
    try {
      message = String(error);
    } catch {
      message = "An unknown error occurred.";
    }
  }

  // Keep arbitrary error text safe inside an HTML comment. encodeURIComponent
  // leaves hyphens untouched, so escape those too to prevent "--" sequences.
  const encoded = encodeURIComponent(JSON.stringify({ name, message }))
    .replace(/-/g, "%2D");
  return "<!--vynn-catch-error:" + encoded + "-->";
}

/** Catches synchronous and deferred errors while consuming child SSR chunks. */
export function Catch(props: CatchServerProps): AsyncIterable<SSRStreamChunk> {
  const owner = getOwner();
  const parentBoundary = getSSRExceptionBoundary();

  const runInParent = <T>(operation: () => T): T => {
    const scoped = () => withSSRExceptionBoundary(parentBoundary, operation);
    return owner ? runWithOwner(owner, scoped) : scoped();
  };

  const renderFallback = async (error: unknown): Promise<string> => {
    if (props.fallback === undefined) {
      if (parentBoundary) return parentBoundary.render(error);
      throw error;
    }

    try {
      const fallback = runInParent(() =>
        typeof props.fallback === "function"
          ? (props.fallback as (scope: CatchServerScope) => AsyncSSRChunkSource)({
              error,
              reset: () => undefined
            })
          : props.fallback
      );
      return await renderToAsyncString(fallback, runInParent);
    } catch (cause) {
      if (parentBoundary) return parentBoundary.render(cause);
      throw cause;
    }
  };

  const boundary: SSRExceptionBoundary = {
    parent: parentBoundary,
    render: renderFallback
  };

  const runInBoundary = <T>(operation: () => T): T => {
    const scoped = () => withSSRExceptionBoundary(boundary, operation);
    return owner ? runWithOwner(owner, scoped) : scoped();
  };

  return (async function* (): AsyncGenerator<SSRStreamChunk> {
    // Give the client one stable range for both the normal child branch and
    // an error fallback rendered before any Await boundary can stream a patch.
    yield "<!--vynn:catch-->";

    try {
      const child = runInBoundary(() =>
        typeof props.children === "function"
          ? (props.children as () => AsyncSSRChunkSource)()
          : props.children ?? null
      );
      yield* renderValueToAsyncChunks(child, runInBoundary);
    } catch (error) {
      // This marker lets hydration select the same Catch branch that produced
      // the server HTML. It is distinct from Vynn's dynamic-range comments.
      yield serializeCatchErrorMarker(error);
      yield await renderFallback(error);
    }

    yield "<!--/vynn:catch-->";
  })();
}
