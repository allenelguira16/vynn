import { describe, expect, it, vi } from "vitest";

import { enterErrorBoundary } from "../../src/context/error-boundary";
import { createOwner, disposeOwner, getOwner, runWithOwner, type Owner } from "../../src/life-cycle/owner";
import { $computed } from "../../src/reactivity/computed";
import { $effect, $renderEffect, batch } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/effect.ts", () => {
  it("runs an effect and tracks state changes", async () => {
    const count = $state(0);
    const values: number[] = [];

    const stop = $effect(() => {
      values.push(count.value);
    });

    await flushEffects();
    count.value = 1;
    await flushEffects();

    expect(values).toEqual([0, 1]);

    stop();
  });

  it("registers the effect computation in its parent's Owner lifecycle", async () => {
    const owner = createOwner(null);
    const count = $state(0);
    const activeOwners: (Owner | null)[] = [];

    const stop = runWithOwner(owner, () => $effect(() => {
      activeOwners.push(getOwner());
      void count.value;
    }));

    const computationOwner = owner.firstChild;
    expect(computationOwner).not.toBeNull();
    expect(computationOwner).not.toBe(owner);
    expect(computationOwner?.parent).toBe(owner);
    expect(activeOwners).toEqual([owner]);

    count.value = 1;
    await flushEffects();

    expect(activeOwners).toEqual([owner, owner]);
    expect(owner.firstChild).toBe(computationOwner);
    expect(computationOwner?.disposed).toBe(false);

    stop();

    expect(computationOwner?.disposed).toBe(true);
    expect(owner.firstChild).toBeNull();
    expect(owner.lastChild).toBeNull();

    disposeOwner(owner);
  });

  it("stops tracking after its disposer is called", async () => {
    const count = $state(0);
    const effect = vi.fn(() => {
      void count.value;
    });
    const stop = $effect(effect);

    await flushEffects();
    stop();
    count.value++;
    await flushEffects();

    expect(effect).toHaveBeenCalledTimes(1);
  });

  it("runs cleanup before the next effect execution", async () => {
    const count = $state(0);
    const calls: string[] = [];

    const stop = $effect(() => {
      calls.push(`run:${count.value}`);
      return () => {
        calls.push(`cleanup:${count.value}`);
      };
    });

    await flushEffects();
    count.value = 1;
    await flushEffects();

    expect(calls).toEqual(["run:0", "cleanup:1", "run:1"]);

    stop();
  });

  it("batches multiple state updates into one effect run", async () => {
    const first = $state(0);
    const second = $state(0);
    const values: number[] = [];

    const stop = $effect(() => {
      values.push(first.value + second.value);
    });

    await flushEffects();

    batch(() => {
      first.value = 1;
      second.value = 2;
    });

    await flushEffects();

    expect(values).toEqual([0, 3]);

    stop();
  });

  it("runs render effects synchronously", () => {
    const count = $state(0);
    const values: number[] = [];

    const stop = $renderEffect(() => {
      values.push(count.value);
    });

    count.value = 1;

    expect(values).toEqual([0, 1]);

    stop();
  });

  it("flushes nested batches once and still flushes when the callback throws", async () => {
    const first = $state(0);
    const second = $state(0);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(first.value + second.value);
    });

    await flushEffects();

    const failure = new Error("batch failed");
    expect(() => batch(() => {
      first.value = 1;

      batch(() => {
        first.value = 2;
        second.value = 3;
      });

      first.value = 4;
      throw failure;
    })).toThrow(failure);

    await flushEffects();

    expect(values).toEqual([0, 7]);
    stop();
  });

  it("does not run an effect that is disposed while waiting in the queue", async () => {
    const count = $state(0);
    const effect = vi.fn(() => {
      void count.value;
    });
    const stop = $effect(effect);

    await flushEffects();
    count.value = 1;
    stop();
    await flushEffects();

    expect(effect).toHaveBeenCalledTimes(1);
  });

  it("runs derived and render work before queued normal effects", async () => {
    const count = $state(0);
    const doubled = $computed(() => count.value * 2);
    const calls: string[] = [];

    const stopEffect = $effect(() => {
      calls.push(`effect:${doubled.value}`);
    });
    const stopRenderEffect = $renderEffect(() => {
      calls.push(`render:${doubled.value}`);
    });

    expect(calls).toEqual(["effect:0", "render:0"]);

    count.value = 1;

    // Derived values and render effects are refreshed synchronously.
    expect(calls).toEqual(["effect:0", "render:0", "render:2"]);

    await flushEffects();

    expect(calls).toEqual([
      "effect:0",
      "render:0",
      "render:2",
      "effect:2",
    ]);

    stopEffect();
    stopRenderEffect();
  });

  it("keeps previous dependencies when an ErrorBoundary handles an effect error", async () => {
    const owner = createOwner(null);
    const previousSource = $state(0);
    const sharedSource = $state(0);
    const nextSource = $state(0);
    const failure = new Error("effect failed");
    const boundary = vi.fn();
    const runs: number[] = [];
    let shouldFail = false;

    const stop = runWithOwner(owner, () => {
      enterErrorBoundary(boundary);
      return $effect(() => {
        if (!shouldFail) {
          runs.push(previousSource.value + sharedSource.value);
          return;
        }

        void sharedSource.value;
        void nextSource.value;
        throw failure;
      });
    });

    await flushEffects();
    shouldFail = true;
    previousSource.value++;
    await flushEffects();

    expect(boundary).toHaveBeenCalledTimes(1);

    // This source was not read by the failed pass. It must remain linked so
    // the next update retries the effect instead of silently losing it.
    previousSource.value++;
    await flushEffects();

    expect(boundary).toHaveBeenCalledTimes(2);
    expect(runs).toEqual([0]);

    stop();
    disposeOwner(owner);
  });

  it("reruns an effect when it invalidates itself during execution", () => {
    const count = $state(0);
    const values: number[] = [];
    const stop = $renderEffect(() => {
      const current = count.value;
      values.push(current);

      if (current === 1) {
        count.value = 2;
      }
    });

    count.value = 1;

    expect(values).toEqual([0, 1, 2]);
    stop();
  });

});
