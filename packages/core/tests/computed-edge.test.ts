import { describe, expect, it } from "vitest";
import { createRoot } from "../src/life-cycle/owner";
import { $computed } from "../src/reactivity/computed";
import { createSource } from "../src/reactivity/graph";
import { $renderEffect } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";
import { getPendingPromise, isPending } from "../src/reactivity/async/pending";
import { PendingReadError } from "../src/reactivity/async/pending-error";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("computed cancellation and equality branches", () => {
  it("supports custom equality and always-notify mode", () => {
    const text = $state("Alpha");
    const caseInsensitive = $computed(
      () => text.value,
      { equals: (previous, next) => previous.toLowerCase() === next.toLowerCase() }
    );
    const alwaysNotify = $computed(() => text.value.length, { equals: false });

    const seenText: string[] = [];
    const seenLength: number[] = [];
    const stopText = $renderEffect(() => { seenText.push(caseInsensitive.value); });
    const stopLength = $renderEffect(() => { seenLength.push(alwaysNotify.value); });

    text.value = "ALPHA";
    expect(seenText).toEqual(["Alpha"]);
    expect(seenLength).toEqual([5, 5]);

    text.value = "Beta";
    expect(seenText).toEqual(["Alpha", "Beta"]);
    expect(seenLength).toEqual([5, 5, 4]);

    stopText();
    stopLength();
  });

  it("aborts the previous getter signal on recompute and the active one on disposal", () => {
    const source = $state(0);
    const signals: AbortSignal[] = [];

    const root = createRoot(dispose => ({
      dispose,
      value: $computed((signal: AbortSignal) => {
        signals.push(signal);
        return source.value;
      })
    }));

    expect(root.value.value).toBe(0);
    source.value = 1;

    expect(root.value.value).toBe(1);
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    root.dispose();
    expect(signals[1]?.aborted).toBe(true);
  });

  it("ignores stale Promise results after a dependency starts a newer request", async () => {
    const source = $state(0);
    const first = deferred<string>();
    const second = deferred<string>();
    const signals: AbortSignal[] = [];

    const root = createRoot(dispose => ({
      dispose,
      value: $computed((signal: AbortSignal) => {
        signals.push(signal);
        return source.value === 0 ? first.promise : second.promise;
      })
    }));

    expect(isPending(root.value)).toBe(true);
    expect(getPendingPromise(root.value)).toBe(first.promise);

    source.value = 1;
    expect(signals[0]?.aborted).toBe(true);
    expect(getPendingPromise(root.value)).toBe(second.promise);

    first.resolve("stale");
    await Promise.resolve();
    expect(isPending(root.value)).toBe(true);

    second.resolve("fresh");
    await Promise.resolve();
    expect(isPending(root.value)).toBe(false);
    expect(root.value.value).toBe("fresh");

    root.dispose();
  });

  it("recovers after synchronous getter errors and exposes the current error", () => {
    const shouldThrow = $state(true);
    const computed = $computed(() => {
      if (shouldThrow.value) throw new Error("getter failed");
      return "recovered";
    });

    expect(() => computed.value).toThrow("getter failed");
    shouldThrow.value = false;
    expect(computed.value).toBe("recovered");
  });

  it("tracks pending reads thrown by a getter and reports its pending Promise", () => {
    const source = createSource();
    const promise = Promise.resolve();
    const computed = $computed(() => {
      throw new PendingReadError(promise, source);
    });

    expect(isPending(computed)).toBe(true);
    expect(getPendingPromise(computed)).toBe(promise);
    expect(() => computed.value).toThrow(PendingReadError);
  });

  it("rejects non-function getters and accepts non-Promise thenable objects", async () => {
    expect(() => $computed(null as never)).toThrow(/requires a getter function/);

    const ordinary = { then: false };
    const sync = $computed(() => ordinary);
    expect(sync.value).toBe(ordinary);

    const thenable = {
      then(resolve: (value: string) => void) {
        resolve("thenable result");
      }
    } as unknown as PromiseLike<string>;
    const asyncValue = $computed(() => thenable);

    await Promise.resolve();
    await Promise.resolve();
    expect(asyncValue.value).toBe("thenable result");
  });

  
  it("uses memo scheduling for no-argument Promise getters and ignores stale results", async () => {
    const source = $state(0);
    const first = deferred<string>();
    const second = deferred<string>();
    let evaluations = 0;

    const root = createRoot(dispose => ({
      dispose,
      value: $computed(() => {
        evaluations++;
        return source.value === 0 ? first.promise : second.promise;
      })
    }));

    expect(evaluations).toBe(1);
    expect(isPending(root.value)).toBe(true);
    expect(getPendingPromise(root.value)).toBe(first.promise);

    source.value = 1;
    expect(evaluations).toBe(2);
    expect(getPendingPromise(root.value)).toBe(second.promise);

    first.resolve("stale");
    await Promise.resolve();
    expect(isPending(root.value)).toBe(true);

    second.resolve("fresh");
    await Promise.resolve();
    expect(isPending(root.value)).toBe(false);
    expect(root.value.value).toBe("fresh");

    root.dispose();
  });

  it("retries a memo getter after a tracked pending read settles", () => {
    const ready = $state(false);
    const pending = deferred<void>();
    const dependency = createSource();
    const computed = $computed(() => {
      if (!ready.value) throw new PendingReadError(pending.promise, dependency);
      return "ready";
    });

    expect(isPending(computed)).toBe(true);
    expect(getPendingPromise(computed)).toBe(pending.promise);

    ready.value = true;

    expect(isPending(computed)).toBe(false);
    expect(computed.value).toBe("ready");
  });
});
