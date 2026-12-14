import { describe, expect, it, vi } from "vitest";

import { $computed } from "../../src/reactivity/computed";
import { $effect, $renderEffect, $renderEffectInternal, batch } from "../../src/reactivity/effect";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $state } from "../../src/reactivity/state";
import { $store } from "../../src/reactivity/store";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/effect.ts", () => {
  it("does not attach a disposal finalizer to effects without cleanup", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      $renderEffect(() => {});
    });

    const computation = owner.children?.[0];
    expect(computation).toBeDefined();
    expect(
      Object.getOwnPropertySymbols(computation!).some(
        (symbol) => symbol.description === "vynn.owner-dispose-callback",
      ),
    ).toBe(false);

    disposeOwner(owner);
  });

  it("batch-disposes parent-owned effects sharing a store source", () => {
    const owner = createOwner(null);
    const state = $store({ value: 0 });
    const observed: number[] = [];

    runWithOwner(owner, () => {
      for (let index = 0; index < 4; index++) {
        $renderEffectInternal(() => {
          observed.push(state.value);
        });
      }
    });

    expect(observed).toEqual([0, 0, 0, 0]);

    disposeOwner(owner);
    state.value = 1;

    expect(observed).toEqual([0, 0, 0, 0]);

    const nextOwner = createOwner(null);
    runWithOwner(nextOwner, () => {
      $renderEffectInternal(() => {
        observed.push(state.value);
      });
    });
    expect(observed).toEqual([0, 0, 0, 0, 1]);

    state.value = 2;
    expect(observed).toEqual([0, 0, 0, 0, 1, 2]);
    disposeOwner(nextOwner);
  });

  it("lets the Owner tree dispose internal effects without a stop handle", () => {
    const owner = createOwner(null);
    const value = $state(0);
    const observed: number[] = [];

    const result = runWithOwner(owner, () =>
      $renderEffectInternal(() => {
        observed.push(value.value);
      }),
    );

    expect(result).toBeUndefined();
    expect(observed).toEqual([0]);

    value.value = 1;
    expect(observed).toEqual([0, 1]);

    disposeOwner(owner);
    value.value = 2;
    expect(observed).toEqual([0, 1]);
  });

  it("releases the disposal finalizer when an effect stops returning cleanup", () => {
    const owner = createOwner(null);
    const enabled = $state(true);
    const calls: string[] = [];

    runWithOwner(owner, () => {
      $renderEffect(() => {
        if (enabled.value) return () => calls.push("cleanup");
      });
    });

    const computation = owner.children?.[0];
    expect(computation).toBeDefined();
    expect(
      Object.getOwnPropertySymbols(computation!).some(
        (symbol) => symbol.description === "vynn.owner-dispose-callback",
      ),
    ).toBe(true);

    enabled.value = false;
    expect(calls).toEqual(["cleanup"]);
    expect(
      Object.getOwnPropertySymbols(computation!).some(
        (symbol) => symbol.description === "vynn.owner-dispose-callback",
      ),
    ).toBe(false);

    disposeOwner(owner);
    expect(calls).toEqual(["cleanup"]);
  });

  it("executes effects in their captured parent Owner context", () => {
    const owner = createOwner(null);
    const count = $state(0);
    const observedOwners: unknown[] = [];
    let stop!: () => void;

    runWithOwner(owner, () => {
      stop = $renderEffect(() => {
        observedOwners.push(getOwner());
        void count.value;
      });
    });

    const computation = owner.children?.[0] as { executionOwner?: unknown } | undefined;
    count.value = 1;

    expect(observedOwners).toEqual([owner, owner]);

    stop();
    expect(computation && "executionOwner" in computation).toBe(false);
    disposeOwner(owner);
  });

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

  it("preserves later queued effects when an earlier effect is disposed", async () => {
    const count = $state(0);
    const calls: string[] = [];
    const stopFirst = $effect(() => {
      calls.push(`first:${count.value}`);
    });
    const stopSecond = $effect(() => {
      calls.push(`second:${count.value}`);
    });

    await flushEffects();

    batch(() => {
      count.value = 1;
      stopFirst();
    });
    await flushEffects();

    expect(calls).toEqual(["first:0", "second:0", "second:1"]);
    stopSecond();
  });

  it("preserves render queue order when an earlier render effect is disposed", () => {
    const count = $state(0);
    const calls: string[] = [];
    const stopFirst = $renderEffect(() => {
      calls.push(`first:${count.value}`);
    });
    const stopSecond = $renderEffect(() => {
      calls.push(`second:${count.value}`);
    });

    batch(() => {
      count.value = 1;
      stopFirst();
    });

    expect(calls).toEqual(["first:0", "second:0", "second:1"]);
    stopSecond();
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
