import { describe, expect, it, vi } from "vitest";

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


  it("keeps the effect disposer idempotent", async () => {
    const count = $state(0);
    const effect = vi.fn(() => {
      void count.value;
    });
    const stop = $effect(effect);

    await flushEffects();

    stop();
    stop();
    count.value = 1;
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
