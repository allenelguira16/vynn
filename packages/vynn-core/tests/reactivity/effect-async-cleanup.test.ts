import { describe, expect, it, vi } from "vitest";

import { $effect } from "../../src/reactivity/effect";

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

describe("async generator effect cleanup", () => {
  it("runs cleanup returned after the generator's final yield", async () => {
    const gate = createDeferred();
    const cleanup = vi.fn();
    const values: string[] = [];

    const stop = $effect(function* () {
      values.push("started");
      yield gate.promise;
      values.push("finished");
      return cleanup;
    });

    await flushPromises();
    expect(values).toEqual(["started"]);
    expect(cleanup).not.toHaveBeenCalled();

    gate.resolve();
    await flushPromises();

    expect(values).toEqual(["started", "finished"]);
    expect(cleanup).not.toHaveBeenCalled();

    stop();
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
