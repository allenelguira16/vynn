import { describe, expect, it } from "vitest";

import { $computed } from "../../src/reactivity/computed";
import { isPendingInternal } from "../../src/reactivity/async/pending";
import { $state } from "../../src/reactivity/state";

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactive async dependency tracking", () => {
  it("resumes dependent state and computed values after an async source resolves", async () => {
    let resolveSource!: (value: number) => void;
    const source = $state<number>(() => new Promise(resolve => {
      resolveSource = resolve;
    }));
    const doubledState = $state(() => source.value * 2);
    const doubledComputed = $computed(() => source.value * 2);

    expect(isPendingInternal(source)).toBe(true);
    expect(isPendingInternal(doubledState)).toBe(true);
    expect(isPendingInternal(doubledComputed)).toBe(true);

    resolveSource(21);
    await flushPromises();

    expect(source.value).toBe(21);
    expect(doubledState.value).toBe(42);
    expect(doubledComputed.value).toBe(42);
    expect(isPendingInternal(source)).toBe(false);
    expect(isPendingInternal(doubledState)).toBe(false);
    expect(isPendingInternal(doubledComputed)).toBe(false);
  });
});
