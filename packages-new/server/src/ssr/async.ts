import type { SSRChild } from "./nodes.js";
import { serializeNodeToAsyncChunks } from "./serialize.js";

export const SSR_FLUSH = Symbol("vynn.ssr.flush");
/** Internal marker emitted once server Router has registered its preflight. */
export const SSR_ROUTER_PREFLIGHT: unique symbol = Symbol.for("vynn.ssr-router-preflight.v1") as never;
export type SSRStreamChunk = string | typeof SSR_FLUSH | typeof SSR_ROUTER_PREFLIGHT;
export type AsyncSSRChunkSource = SSRChild | Iterable<string> | AsyncIterable<SSRStreamChunk>;
export type AsyncChunkRunner = <T>(operation: () => T) => T;

export interface AsyncBoundaryScheduler {
  readonly run: AsyncChunkRunner;
  readonly cancelled: boolean;
  enqueue(render: () => Promise<string>): void;
  cancel(): void;
  drain(): AsyncGenerator<SSRStreamChunk>;
}

let activeBoundaryScheduler: AsyncBoundaryScheduler | null = null;

export function getAsyncBoundaryScheduler(): AsyncBoundaryScheduler | null {
  return activeBoundaryScheduler;
}

export function withAsyncBoundaryScheduler<T>(
  scheduler: AsyncBoundaryScheduler,
  operation: () => T
): T {
  const previous = activeBoundaryScheduler;
  activeBoundaryScheduler = scheduler;
  try {
    return operation();
  } finally {
    activeBoundaryScheduler = previous;
  }
}

export function createAsyncBoundaryScheduler(
  run: AsyncChunkRunner
): AsyncBoundaryScheduler {
  const pending = new Set<Promise<string>>();
  let cancelled = false;
  let resolveCancellation!: () => void;
  const cancellation = new Promise<void>(resolve => {
    resolveCancellation = resolve;
  });

  return {
    run,
    get cancelled(): boolean {
      return cancelled;
    },
    enqueue(render): void {
      if (cancelled) return;
      pending.add(Promise.resolve().then(() => cancelled ? "" : render()));
    },
    cancel(): void {
      if (cancelled) return;
      cancelled = true;
      pending.clear();
      resolveCancellation();
    },
    async *drain(): AsyncGenerator<SSRStreamChunk> {
      while (!cancelled && pending.size > 0) {
        const completed = await Promise.race([
          ...[...pending].map(promise =>
            promise.then(value => ({ promise, value, cancelled: false as const }))
          ),
          cancellation.then(() => ({ cancelled: true as const }))
        ]);
        if (completed.cancelled) return;
        pending.delete(completed.promise);
        yield completed.value;
        yield SSR_FLUSH;
      }
    }
  };
}

function isAsyncIterable(value: unknown): value is AsyncIterable<SSRStreamChunk> {
  return typeof value === "object" && value !== null &&
    Symbol.asyncIterator in value &&
    typeof (value as AsyncIterable<SSRStreamChunk>)[Symbol.asyncIterator] === "function";
}

function isChunkIterable(value: unknown): value is Iterable<string> {
  return typeof value === "object" && value !== null &&
    Symbol.iterator in value &&
    typeof (value as Iterable<string>)[Symbol.iterator] === "function";
}

/** Normalizes SSR node trees and sync/async generated iterators into stream chunks. */
export async function* renderValueToAsyncChunks(
  value: AsyncSSRChunkSource,
  run?: AsyncChunkRunner
): AsyncGenerator<SSRStreamChunk> {
  if (isAsyncIterable(value)) {
    const iterator = value[Symbol.asyncIterator]();
    let completed = false;
    try {
      while (true) {
        const next = run ? await run(() => iterator.next()) : await iterator.next();
        if (next.done) {
          completed = true;
          return;
        }
        yield next.value;
      }
    } finally {
      if (!completed) await iterator.return?.(undefined);
    }
  }

  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    isChunkIterable(value) &&
    !("kind" in value)
  ) {
    const iterator = value[Symbol.iterator]();
    let completed = false;
    try {
      while (true) {
        const next = run ? run(() => iterator.next()) : iterator.next();
        if (next.done) {
          completed = true;
          return;
        }
        yield next.value;
      }
    } finally {
      if (!completed) iterator.return?.();
    }
  }

  for await (const chunk of serializeNodeToAsyncChunks(value as SSRChild, run)) {
    yield typeof chunk === "string" ? chunk : chunk as typeof SSR_FLUSH;
  }
}

export async function renderToAsyncString(
  value: AsyncSSRChunkSource,
  run?: AsyncChunkRunner
): Promise<string> {
  let output = "";
  for await (const chunk of renderValueToAsyncChunks(value, run)) {
    if (typeof chunk === "string") output += chunk;
  }
  return output;
}
