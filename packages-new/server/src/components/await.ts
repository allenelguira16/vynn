import {
  createOwner,
  enterAsyncBoundary,
  getOwner,
  PendingReadError,
  runWithOwner
} from "@vynn-new/reactivity";
import { serializeServerFunctionValue } from "@vynn-new/server-functions/serialization";
import type { AsyncSSRChunkSource, SSRStreamChunk } from "../ssr/async.js";
import {
  getAsyncBoundaryScheduler,
  renderToAsyncString,
  SSR_FLUSH
} from "../ssr/async.js";
import { serializeAttributeValue } from "../ssr/serialize.js";
import {
  getSSRExceptionBoundary,
  withSSRExceptionBoundary
} from "../ssr/error-boundary.js";

export interface AwaitServerScope<T = unknown> {
  readonly result: T;
}

export interface AwaitServerProps<T = unknown> {
  readonly value?: T | PromiseLike<T>;
  readonly fallback?: AsyncSSRChunkSource | (() => AsyncSSRChunkSource);
  readonly catch?: (error: unknown) => AsyncSSRChunkSource;
  readonly children?: ((scope: AwaitServerScope<T>) => AsyncSSRChunkSource) | AsyncSSRChunkSource;
}

interface AwaitRenderResult {
  readonly html: string;
  readonly kind: "value" | "error" | "caught";
  readonly value?: unknown;
  readonly hasValue: boolean;
}

let nextAsyncBoundaryId = 0;

function serializePatchValue(value: unknown): string {
  try {
    const encoded = JSON.stringify(serializeServerFunctionValue(value));
    return encoded === undefined
      ? ""
      : serializeAttributeValue("data-vynn-async-value", encoded);
  } catch {
    // HTML can still be streamed for values that intentionally cannot cross
    // the server/client boundary; those patches are displayed but not adopted.
    return "";
  }
}

function serializePatchKind(kind: "value" | "error" | "caught"): string {
  return kind === "value"
    ? ""
    : serializeAttributeValue("data-vynn-async-kind", kind);
}

function hasRenderPropChildren<T>(props: AwaitServerProps<T>): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(props, "children");
  return descriptor !== undefined &&
    "value" in descriptor &&
    typeof descriptor.value === "function";
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return ((typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as PromiseLike<T>).then === "function");
}

function resolveSource(value: AsyncSSRChunkSource | (() => AsyncSSRChunkSource) | undefined): AsyncSSRChunkSource {
  return typeof value === "function" ? (value as () => AsyncSSRChunkSource)() : value ?? null;
}

/**
 * Establishes an owner-scoped async boundary around the child render.
 *
 * Pending reactive reads are collected by the same runtime integration used
 * by the DOM renderer. The initial child render is attempted once; when it
 * suspends, the fallback is streamed and the boundary's child branch is
 * resolved after the collected work settles.
 */
export function Await<T = unknown>(props: AwaitServerProps<T>): AsyncIterable<SSRStreamChunk> {
  const renderProp = hasRenderPropChildren(props);
  const parentOwner = getOwner();
  const owner = createOwner(parentOwner, { identity: false });
  const pending = new Set<PromiseLike<unknown>>();
  const scheduler = getAsyncBoundaryScheduler();
  const exceptionBoundary = getSSRExceptionBoundary();
  const id = "async-" + nextAsyncBoundaryId++;

  runWithOwner(owner, () => {
    enterAsyncBoundary(promise => pending.add(promise));
  });

  const runInBoundary = <TResult>(operation: () => TResult): TResult => {
    const scoped = () => runWithOwner(owner, () =>
      withSSRExceptionBoundary(exceptionBoundary, operation)
    );
    return scheduler ? scheduler.run(scoped) : scoped();
  };

  // Fallback content belongs to the parent subtree, not this boundary's
  // child-read collector. An outer Await can still observe its own fallback.
  const runInParent = <TResult>(operation: () => TResult): TResult => {
    const scoped = () => withSSRExceptionBoundary(exceptionBoundary, () =>
      parentOwner ? runWithOwner(parentOwner, operation) : operation()
    );
    return scheduler ? scheduler.run(scoped) : scoped();
  };

  const renderChildren = async (result: T): Promise<string> => {
    const source = runInBoundary(() =>
      renderProp
        ? (props.children as (scope: AwaitServerScope<T>) => AsyncSSRChunkSource)({ result })
        : (props.children as AsyncSSRChunkSource | undefined) ?? null
    );
    return renderToAsyncString(source, runInBoundary);
  };

  const renderError = async (error: unknown): Promise<AwaitRenderResult> => {
    if (props.catch !== undefined) {
      const source = runInBoundary(() => props.catch!(error));
      const html = await renderToAsyncString(source, runInBoundary);
      return { html, kind: "error", value: error, hasValue: true };
    }
    if (exceptionBoundary) {
      const html = await exceptionBoundary.render(error);
      return { html, kind: "caught", value: error, hasValue: true };
    }
    throw error;
  };

  const renderAfterPending = async (
    initialValue: T,
    initialHasValue: boolean,
    initialPromise?: PromiseLike<T>,
    valueReadPending = false
  ): Promise<AwaitRenderResult | null> => {
    let result = initialValue;
    let hasValue = initialHasValue;
    let promise = initialPromise;

    while (!scheduler?.cancelled) {
      if (pending.size > 0) {
        await Promise.allSettled([...pending].map(value => Promise.resolve(value)));
      }
      pending.clear();

      try {
        if (promise) {
          result = await Promise.resolve(promise);
          hasValue = true;
          promise = undefined;
        } else if (valueReadPending) {
          const value = runInBoundary(() => props.value);
          if (isPromiseLike<T>(value)) {
            promise = value;
            valueReadPending = false;
            pending.add(value);
            continue;
          }
          result = value as T;
          hasValue = value !== undefined;
          valueReadPending = false;
        }

        const html = await renderChildren(result);
        if (pending.size > 0) continue;
        return {
          html,
          kind: "value",
          ...(hasValue ? { value: result } : {}),
          hasValue
        };
      } catch (error) {
        if (error instanceof PendingReadError) {
          pending.add(error.promise);
          continue;
        }
        return renderError(error);
      }
    }

    return null;
  };

  return (async function* (): AsyncGenerator<SSRStreamChunk> {
    let value = undefined as T;
    let hasValue = false;
    let valuePromise: PromiseLike<T> | undefined;
    let valueReadPending = false;
    let initialHTML: string | undefined;

    try {
      const currentValue = runInBoundary(() => props.value);
      if (isPromiseLike<T>(currentValue)) {
        valuePromise = currentValue;
        pending.add(currentValue);
      } else {
        value = currentValue as T;
        hasValue = currentValue !== undefined;
        try {
          initialHTML = await renderChildren(value);
        } catch (error) {
          if (!(error instanceof PendingReadError)) throw error;
          pending.add(error.promise);
        }
      }
    } catch (error) {
      if (!(error instanceof PendingReadError)) throw error;
      pending.add(error.promise);
      valueReadPending = true;
    }

    if (pending.size === 0) {
      yield "<!--vynn:" + id + ":ready-->";
      if (hasValue) {
        const payload = serializePatchValue(value);
        yield '<template data-vynn-async-result="' + id + '"' + payload + "></template>";
      }
      yield initialHTML ?? "";
      yield "<!--/vynn:" + id + ":ready-->";
      return;
    }

    const fallback = await renderToAsyncString(
      runInParent(() => resolveSource(props.fallback)),
      runInParent
    );
    yield "<!--vynn:" + id + "-->";
    yield fallback;
    yield "<!--/vynn:" + id + "-->";

    const renderPatch = async (): Promise<string> => {
      const resolved = await renderAfterPending(
        value,
        hasValue,
        valuePromise,
        valueReadPending
      );
      if (resolved === null || scheduler?.cancelled) return "";

      const renderPropAttribute = renderProp
        ? ' data-vynn-async-render-prop=""'
        : "";
      return '<template data-vynn-async-patch="' + id + '"' +
        renderPropAttribute +
        serializePatchKind(resolved.kind) +
        (resolved.hasValue ? serializePatchValue(resolved.value) : "") +
        ">" + resolved.html + "</template>";
    };

    if (scheduler) {
      scheduler.enqueue(renderPatch);
      return;
    }

    const patch = await renderPatch();
    if (patch) yield patch;
    yield SSR_FLUSH;
  })();
}
