import { describe, expect, it } from "vitest";
import { $computed } from "../src/reactivity/computed";
import { isPending } from "../src/reactivity/async/pending";
import { PendingReadError } from "../src/reactivity/async/pending-error";
import { resolve } from "../src/reactivity/async/resolve";
import { $state } from "../src/reactivity/state";
import { $effect, $renderEffect } from "../src/reactivity/effect";

describe("async computed resources", () => {
  it("exposes pending state and resolves a Promise getter", async () => {
    const resource = $computed(async () => 42);

    expect(isPending(resource)).toBe(true);
    expect(() => resource.value).toThrow(PendingReadError);
    await expect(resolve(resource)).resolves.toBe(42);
    expect(isPending(resource)).toBe(false);
    expect(resource.value).toBe(42);
  });

  it("recomputes from reactive dependencies and ignores stale Promise results", async () => {
    const count = $state(1);
    const resolvers: Array<(value: number) => void> = [];
    const resource = $computed(() => {
      const current = count.value;
      return new Promise<number>(resolvePromise => {
        resolvers.push(value => resolvePromise(value + current - 1));
      });
    });

    const seen: number[] = [];
    const stop = $effect(() => {
      try {
        seen.push(resource.value);
      } catch {
        seen.push(-1);
      }
    });

    count.value = 2;
    await Promise.resolve();

    resolvers[0]!(10);
    await Promise.resolve();
    resolvers[1]!(20);
    await Promise.resolve();

    expect(resource.value).toBe(21);
    stop();
  });

  it("notifies value readers when an already-resolved resource becomes pending again", async () => {
    const refresh = $state(false);
    let finish!: (value: number) => void;

    const resource = $computed(() => {
      const isRefreshing = refresh.value;

      if (!isRefreshing) return Promise.resolve(42);

      return new Promise<number>(resolvePromise => {
        finish = resolvePromise;
      });
    });

    await expect(resolve(resource)).resolves.toBe(42);

    const reads: string[] = [];
    const stop = $renderEffect(() => {
      try {
        reads.push("value:" + resource.value);
      } catch (cause) {
        if (cause instanceof PendingReadError) reads.push("pending");
        else throw cause;
      }
    });

    refresh.value = true;

    expect(reads).toEqual(["value:42", "pending"]);

    finish(42);
    await Promise.resolve();

    expect(reads).toEqual(["value:42", "pending", "value:42"]);
    stop();
  });

  it("retries when a dependency read is pending", async () => {
    const source = $computed(async () => "ready");
    const derived = $computed(() => source.value + "!");
    await expect(resolve(derived)).resolves.toBe("ready!");
    expect(derived.value).toBe("ready!");
  });
});
