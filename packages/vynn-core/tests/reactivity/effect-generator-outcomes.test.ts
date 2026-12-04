import { describe, expect, it, vi } from "vitest";

import { enterErrorBoundary } from "../../src/context/error-boundary";
import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 12; index++) {
    await Promise.resolve();
  }
}

describe("async generator effect outcomes", () => {
  it("keeps cleanup returned by a generator that completes without yielding", () => {
    const cleanup = vi.fn();
    const stop = $effect(function* () {
      yield* [];
      return cleanup;
    });

    stop();
    stop();

    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("routes rejected async generator work to the owning error boundary", async () => {
    const owner = createOwner(null);
    const boundary = vi.fn();
    const gate = createDeferred();
    const failure = new Error("async effect failed");

    const stop = runWithOwner(owner, () => {
      enterErrorBoundary(boundary);
      return $effect(function* () {
        yield gate.promise;
      });
    });

    gate.reject(failure);
    await flushPromises();

    expect(boundary).toHaveBeenCalledExactlyOnceWith(failure);

    stop();
    disposeOwner(owner);
  });

  it("ignores a rejected yield after its effect has been stopped", async () => {
    const gate = createDeferred();
    const failure = new Error("late rejection");
    const generation = $state(0);
    const boundary = vi.fn();
    const owner = createOwner(null);

    const stop = runWithOwner(owner, () => {
      enterErrorBoundary(boundary);
      return $effect(function* () {
        void generation.value;
        yield gate.promise;
      });
    });

    await flushPromises();
    stop();
    gate.reject(failure);
    await flushPromises();

    expect(boundary).not.toHaveBeenCalled();
    disposeOwner(owner);
  });
});
