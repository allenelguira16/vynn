import { describe, expect, it } from "vitest";

import "../../src/life-cycle/server-context";

import { $computed } from "../../src/reactivity/computed";
import { $state } from "../../src/reactivity/state";
import { supportsAsyncTracking, untrack } from "../../src/reactivity/graph";

async function flushAsyncWork(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

describe("server async dependency tracking", () => {
  it("tracks dependencies first read after await", async () => {
    const userId = $state(1);
    let runs = 0;

    const user = $computed(async () => {
      runs++;
      await Promise.resolve();

      return userId.value;
    });

    expect(supportsAsyncTracking()).toBe(true);

    await flushAsyncWork();

    expect(user.value).toBe(1);
    expect(runs).toBe(1);

    userId.value = 2;
    await flushAsyncWork();

    expect(user.value).toBe(2);
    expect(runs).toBe(2);
  });

  it("keeps concurrent async computations isolated", async () => {
    const firstId = $state(1);
    const secondId = $state(10);
    let firstRuns = 0;
    let secondRuns = 0;

    const first = $computed(async () => {
      firstRuns++;
      await new Promise<void>(resolve => setTimeout(resolve, 2));

      return firstId.value;
    });

    const second = $computed(async () => {
      secondRuns++;
      await Promise.resolve();

      return secondId.value;
    });

    await new Promise<void>(resolve => setTimeout(resolve, 5));

    expect(first.value).toBe(1);
    expect(second.value).toBe(10);

    firstId.value = 2;
    await new Promise<void>(resolve => setTimeout(resolve, 5));

    expect(first.value).toBe(2);
    expect(second.value).toBe(10);
    expect(firstRuns).toBe(2);
    expect(secondRuns).toBe(1);

    secondId.value = 20;
    await flushAsyncWork();

    expect(first.value).toBe(2);
    expect(second.value).toBe(20);
    expect(firstRuns).toBe(2);
    expect(secondRuns).toBe(2);
  });

  it("keeps untrack disabled across await", async () => {
    const count = $state(1);
    let runs = 0;

    const value = $computed(async () => {
      runs++;

      return untrack(async () => {
        await Promise.resolve();
        return count.value;
      });
    });

    await flushAsyncWork();

    expect(value.value).toBe(1);
    expect(runs).toBe(1);

    count.value = 2;
    await flushAsyncWork();

    expect(value.value).toBe(1);
    expect(runs).toBe(1);
  });
});
