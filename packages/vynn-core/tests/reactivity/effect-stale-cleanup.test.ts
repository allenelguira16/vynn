import { describe, expect, it } from "vitest";

import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

describe("async generator effect cleanup ownership", () => {
  it("ignores cleanup returned by a stale run and retains cleanup from the current run", async () => {
    const generation = $state(0);
    const gates = [createDeferred(), createDeferred(), createDeferred()];
    const cleanups: number[] = [];

    const stop = $effect(function* () {
      const current = generation.value;
      yield gates[current].promise;
      return () => {
        cleanups.push(current);
      };
    });

    await flushPromises();

    generation.value = 1;
    await flushPromises();

    gates[0].resolve();
    await flushPromises();
    expect(cleanups).toEqual([]);

    gates[1].resolve();
    await flushPromises();

    generation.value = 2;
    await flushPromises();
    expect(cleanups).toEqual([1]);

    stop();
    gates[2].resolve();
    await flushPromises();

    expect(cleanups).toEqual([1]);
  });
});
