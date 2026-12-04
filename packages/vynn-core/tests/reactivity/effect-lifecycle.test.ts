import { describe, expect, it, vi } from "vitest";

import { enterErrorBoundary } from "../../src/context/error-boundary";
import { $effect, $renderEffect } from "../../src/reactivity/effect";
import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import { $state } from "../../src/reactivity/state";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";

async function flushEffects(): Promise<void> {
  for (let index = 0; index < 4; index++) {
    await Promise.resolve();
  }
}

describe("reactivity/effect lifecycle", () => {
  it("runs final cleanup and stops when the owning owner is disposed", async () => {
    const owner = createOwner(null);
    const value = $state(0);
    const seen: number[] = [];
    const cleanup = vi.fn();

    runWithOwner(owner, () => {
      $effect(() => {
        seen.push(value.value);
        return cleanup;
      });
    });

    await flushEffects();
    expect(seen).toEqual([0]);

    disposeOwner(owner);
    value.value = 1;
    await flushEffects();

    expect(seen).toEqual([0]);
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("routes effect callback errors to the nearest error boundary", () => {
    const owner = createOwner(null);
    const boundary = vi.fn();
    const failure = new Error("effect callback failed");

    runWithOwner(owner, () => enterErrorBoundary(boundary));
    const stop = runWithOwner(owner, () => $effect(() => {
      throw failure;
    }));

    expect(boundary).toHaveBeenCalledExactlyOnceWith(failure);

    stop();
    disposeOwner(owner);
  });

  it("routes cleanup errors to the nearest error boundary and continues the effect", async () => {
    const owner = createOwner(null);
    const boundary = vi.fn();
    const value = $state(0);
    const failure = new Error("effect cleanup failed");
    let runs = 0;

    const stop = runWithOwner(owner, () => {
      enterErrorBoundary(boundary);
      return $effect(() => {
        runs++;
        void value.value;

        if (runs === 1) {
          return () => {
            throw failure;
          };
        }
      });
    });

    value.value = 1;
    await flushEffects();

    expect(runs).toBe(2);
    expect(boundary).toHaveBeenCalledExactlyOnceWith(failure);

    stop();
    disposeOwner(owner);
  });

  it("ignores NotReadyError values raised during an effect", () => {
    expect(() => $effect(() => {
      throw new NotReadyError(Promise.resolve());
    })).not.toThrow();
  });

  it("rejects generator callbacks for synchronous render effects", () => {
    const callback = (function* () {
      yield Promise.resolve();
    }) as unknown as () => void;

    expect(() => $renderEffect(callback)).toThrow(
      "$renderEffect() must remain synchronous and cannot use a generator.",
    );
  });

  it("rejects creating effects inside a disposed owner", () => {
    const owner = createOwner(null);
    disposeOwner(owner);

    expect(() => runWithOwner(owner, () => $effect(() => {}))).toThrow(
      "Cannot create an effect inside a disposed owner.",
    );
  });

  it("rethrows non-Error failures when no boundary is available", () => {
    expect(() => $effect(() => {
      throw "effect failed";
    })).toThrow("effect failed");
  });
});
