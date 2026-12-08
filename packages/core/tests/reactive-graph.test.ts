import { describe, expect, it } from "vitest";
import { $computed } from "../src/reactivity/computed";
import { batch, untrack, $renderEffect } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";

describe("reactive graph scheduling", () => {
  it("flushes nested batches once after the outer transaction", () => {
    const count = $state(0);
    const seen: number[] = [];
    const stop = $renderEffect(() => {
      seen.push(count.value);
    });

    batch(() => {
      count.value = 1;
      batch(() => {
        count.value = 2;
        count.value = 3;
      });
      expect(seen).toEqual([0]);
    });

    expect(seen).toEqual([0, 3]);
    stop();
  });

  it("does not subscribe to reads performed inside untrack", () => {
    const tracked = $state(0);
    const ignored = $state(0);
    const seen: number[] = [];
    const stop = $renderEffect(() => {
      seen.push(tracked.value);
      untrack(() => ignored.value);
    });

    ignored.value = 1;
    expect(seen).toEqual([0]);

    tracked.value = 1;
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it("suppresses downstream updates when a computed value compares equal", () => {
    const count = $state(0);
    const parity = $computed(() => count.value % 2);
    const seen: number[] = [];
    const stop = $renderEffect(() => {
      seen.push(parity.value);
    });

    count.value = 2;
    expect(seen).toEqual([0]);

    count.value = 3;
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it("runs the previous render cleanup before recomputing and the final cleanup on dispose", () => {
    const count = $state(0);
    const cleaned: number[] = [];
    const stop = $renderEffect(() => {
      const value = count.value;
      return () => cleaned.push(value);
    });

    count.value = 1;
    expect(cleaned).toEqual([0]);

    stop();
    expect(cleaned).toEqual([0, 1]);
  });

  it("supports batches that do not mutate tracked sources", () => {
    const count = $state(1);
    const seen: number[] = [];
    const stop = $renderEffect(() => {
      seen.push(count.value);
    });

    batch(() => {});
    expect(seen).toEqual([1]);
    stop();
  });
});
