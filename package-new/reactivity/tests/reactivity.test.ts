import { describe, expect, it, vi } from "vitest";
import { getOwnerContext } from "../src/lifecycle";
import { setOwnerErrorHandler } from "../src/owner";
import {
  $computed, $effect, $renderEffect, $state, $store, batch,
  createOwner, disposeOwner, getOwner, isPending, onDestroy, onMount,
  resolve, runWithOwner,
} from "../src";
import {
  flushOwnerMounts,
  takeOwnerMounts,
  runOwnerMountCallbacks,
} from "../src/lifecycle";
import { PendingReadError } from "../src/async";

describe("@vynn/reactivity", () => {
  it("tracks state and computed values", () => {
    const count = $state(1);
    const doubled = $computed(() => count.value * 2);
    expect(doubled.value).toBe(2);
    count.value = 2;
    expect(doubled.value).toBe(4);
  });

  it("batches derived and render-effect updates", () => {
    const first = $state(1);
    const second = $state(2);
    const total = $computed(() => first.value + second.value);
    const seen: number[] = [];
    const stop = $renderEffect(() => { seen.push(total.value); });
    batch(() => { first.value = 4; second.value = 5; first.value = 6; });
    expect(total.value).toBe(11);
    expect(seen).toEqual([3, 11]);
    stop();
  });

  it("supports nested computed values", () => {
    const count = $state(1);
    const doubled = $computed(() => count.value * 2);
    const label = $computed(() => `Count: ${doubled.value}`);
    expect(label.value).toBe("Count: 2");
    count.value = 3;
    expect(label.value).toBe("Count: 6");
  });

  it("schedules ordinary effects and disposes their cleanup", async () => {
    const count = $state(0);
    const seen: number[] = [];
    const cleanup = vi.fn();
    const stop = $effect(() => { seen.push(count.value); return cleanup; });
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual([0]);
    count.value = 1;
    await Promise.resolve();
    expect(seen).toEqual([0, 1]);
    expect(cleanup).toHaveBeenCalledTimes(1);
    stop();
    expect(cleanup).toHaveBeenCalledTimes(2);
  });

  it("tracks effect dependencies after generator yields and runs its cleanup", async () => {
    const source = $state(1);
    const seen: number[] = [];
    const cleanups: number[] = [];

    const stop = $effect(function* () {
      yield Promise.resolve();
      seen.push(source.value);
      return () => { cleanups.push(source.value); };
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([1]);

    source.value = 2;
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([1, 2]);
    expect(cleanups).toEqual([2]);

    stop();
    expect(cleanups).toEqual([2, 2]);
  });

  it("restores Owner context for generator effect steps after yield", async () => {
    const owner = createOwner();
    const seen: Array<ReturnType<typeof getOwner>> = [];
    let stop!: () => void;

    runWithOwner(owner, () => {
      stop = $effect(function* () {
        yield Promise.resolve();
        seen.push(getOwner());
      });
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toBeNull();
    stop();
    disposeOwner(owner);
  });

  it("runs render effects synchronously", () => {
    const count = $state(0);
    const seen: number[] = [];
    const stop = $renderEffect(() => { seen.push(count.value); });
    count.value = 1;
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it("disposes graph nodes with their Owner", () => {
    const count = $state(0);
    const seen: number[] = [];
    const owner = createOwner();
    runWithOwner(owner, () => { $renderEffect(() => { seen.push(count.value); }); });
    expect(seen).toEqual([0]);
    disposeOwner(owner);
    count.value = 1;
    expect(seen).toEqual([0]);
  });

  it("cleans child Owners and registered cleanup between effect executions", () => {
    const value = $state(0);
    const cleaned: number[] = [];
    const owner = createOwner();

    runWithOwner(owner, () => {
      $renderEffect(() => {
        const current = value.value;
        const child = createOwner();
        runWithOwner(child, () => {
          onDestroy(() => { cleaned.push(current); });
        });
      });
    });

    value.value = 1;
    expect(cleaned).toEqual([0]);

    disposeOwner(owner);
    expect(cleaned).toEqual([0, 1]);
  });

  it("disposes sibling Owners safely when one child's cleanup disposes another", () => {
    const parent = createOwner(null);
    const first = createOwner(parent);
    const second = createOwner(parent);

    runWithOwner(second, () => {
      onDestroy(() => disposeOwner(first));
    });

    expect(() => disposeOwner(parent)).not.toThrow();
    expect(first.disposed).toBe(true);
    expect(second.disposed).toBe(true);
    expect(parent.children).toHaveLength(0);
  });

  it("cleans computation siblings safely when one cleanup disposes another", () => {
    const source = $state(0);
    const parent = createOwner();
    const firstChildren: ReturnType<typeof createOwner>[] = [];

    runWithOwner(parent, () => {
      $renderEffect(() => {
        source.value;
        const computationOwner = getOwner()!;
        const firstChild = createOwner(computationOwner);
        firstChildren.push(firstChild);
        const secondChild = createOwner(computationOwner);
        runWithOwner(secondChild, () => {
          onDestroy(() => disposeOwner(firstChild));
        });
      });
    });

    expect(() => { source.value = 1; }).not.toThrow();
    expect(firstChildren[0]?.disposed).toBe(true);
    disposeOwner(parent);
  });

  it("routes effect errors to the nearest Owner error handler", () => {
    const owner = createOwner();
    const errors: unknown[] = [];
    setOwnerErrorHandler(owner, error => {
      errors.push(error);
    });

    runWithOwner(owner, () => {
      $renderEffect(() => {
        throw new Error("render effect failed");
      });
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
    expect((errors[0] as Error).message).toBe("render effect failed");
    disposeOwner(owner);
  });

  it("delegates declined Owner errors to an ancestor handler", () => {
    const root = createOwner();
    const child = createOwner(root);
    const seen: string[] = [];
    setOwnerErrorHandler(root, error => {
      seen.push((error as Error).message);
    });
    setOwnerErrorHandler(child, () => false);

    runWithOwner(child, () => {
      $renderEffect(() => {
        throw new Error("declined by child");
      });
    });

    expect(seen).toEqual(["declined by child"]);
    disposeOwner(root);
  });

  it("continues an effect rerun after child cleanup throws", () => {
    const owner = createOwner();
    const value = $state(0);
    const seen: number[] = [];
    const errors: unknown[] = [];
    setOwnerErrorHandler(owner, error => {
      errors.push(error);
    });

    runWithOwner(owner, () => {
      $renderEffect(() => {
        const current = value.value;
        seen.push(current);
        const child = createOwner();
        runWithOwner(child, () => {
          onDestroy(() => {
            if (current === 0) throw new Error("child cleanup failed");
          });
        });
      });
    });

    value.value = 1;
    expect(seen).toEqual([0, 1]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
    disposeOwner(owner);
  });

  it("routes generator effect errors after yield to the Owner error handler", async () => {
    const owner = createOwner();
    const errors: unknown[] = [];
    setOwnerErrorHandler(owner, error => {
      errors.push(error);
    });

    runWithOwner(owner, () => {
      $effect(function* () {
        yield Promise.resolve();
        throw new Error("async effect failed");
      });
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("async effect failed");
    disposeOwner(owner);
  });

  it("rejects lifecycle registration while an Owner is disposing", () => {
    const owner = createOwner();
    runWithOwner(owner, () => {
      onDestroy(() => {
        expect(() => onDestroy(() => {})).toThrow(/disposing Owner/);
        expect(() => onMount(() => {})).toThrow(/disposing Owner/);
      });
    });
    disposeOwner(owner);
  });

  it("runs destroy cleanups in reverse order", () => {
    const owner = createOwner();
    const seen: number[] = [];
    runWithOwner(owner, () => { onDestroy(() => { seen.push(1); }); onDestroy(() => { seen.push(2); }); });
    disposeOwner(owner);
    expect(seen).toEqual([2, 1]);
  });

  it("takes mount callbacks per transparent component invocation", () => {
    const owner = createOwner();
    const seen: number[] = [];
    runWithOwner(owner, () => {
      onMount(() => { seen.push(0); });
      const start = owner.mounts?.length ?? 0;
      onMount(() => { seen.push(1); });
      onMount(() => { seen.push(2); });
      const invocation = takeOwnerMounts(owner, start);
      expect(invocation).toHaveLength(2);
      expect(seen).toEqual([]);
      runOwnerMountCallbacks(owner, invocation);
      expect(seen).toEqual([1, 2]);
    });
    flushOwnerMounts(owner);
    expect(seen).toEqual([1, 2, 0]);
    disposeOwner(owner);
  });

  it("only runs mount callbacks when the client flushes them", () => {
    const owner = createOwner();
    const seen: string[] = [];
    runWithOwner(owner, () => onMount(() => { seen.push("mounted"); return () => seen.push("destroyed"); }));
    expect(seen).toEqual([]);
    flushOwnerMounts(owner);
    expect(seen).toEqual(["mounted"]);
    disposeOwner(owner);
    expect(seen).toEqual(["mounted", "destroyed"]);
  });

  it("runs computed getters without exposing an Owner but retains parent disposal", () => {
    const owner = createOwner();
    const count = $state(2);
    let observedOwner = owner;
    let value!: ReturnType<typeof $computed<number>>;
    runWithOwner(owner, () => {
      value = $computed(() => { observedOwner = getOwner() as typeof owner; return count.value * 3; });
    });
    expect(value.value).toBe(6);
    expect(observedOwner).toBeNull();
    disposeOwner(owner);
    count.value = 4;
    expect(value.value).toBe(6);
  });

  it("recovers computed values after a getter error", () => {
    const enabled = $state(true);
    const source = $state(7);
    const doubled = $computed(() => {
      if (enabled.value) throw new Error("pending condition");
      return source.value * 2;
    });
    expect(() => doubled.value).toThrow("pending condition");
    enabled.value = false;
    expect(doubled.value).toBe(14);
  });

  it("prevents creating reactive primitives inside a computed getter", () => {
    const invalid = $computed(() => $state(1).value);
    expect(() => invalid.value).toThrow(/cannot be created inside/);
  });

  it("retains the creating Owner context in an ownerless computed getter", () => {
    const owner = createOwner();
    const key = Symbol("context");
    const count = $state(2);
    let seen: number | undefined;
    runWithOwner(owner, () => {
      owner.context = new Map([[key, 42]]);
      const value = $computed(() => {
        seen = getOwnerContext<number>(key);
        return count.value;
      });
      expect(value.value).toBe(2);
    });
    expect(seen).toBe(42);
    disposeOwner(owner);
  });

  it("tracks array length when truncating a store", () => {
    const state = $store({ rows: [1, 2, 3] });
    const length = $computed(() => state.rows.length);
    expect(length.value).toBe(3);
    state.rows.length = 1;
    expect(length.value).toBe(1);
  });

  it("exposes pending async state and resolves it without losing the pending read", async () => {
    let finish!: (value: number) => void;
    const state = $state(() => new Promise<number>(resolveValue => {
      finish = resolveValue;
    }));

    expect(isPending(state)).toBe(true);
    expect(() => state.value).toThrow(PendingReadError);

    const resolved = resolve(state);
    finish(42);

    await expect(resolved).resolves.toBe(42);
    expect(state.value).toBe(42);
    expect(isPending(state)).toBe(false);
  });

  it("aborts stale async computed runs and ignores stale settlements", async () => {
    const input = $state(1);
    const resolvers: Array<(value: number) => void> = [];
    const signals: AbortSignal[] = [];
    const result = $computed((signal: AbortSignal) => {
      signals.push(signal);
      const current = input.value;
      return new Promise<number>(resolveValue => {
        resolvers.push(value => resolveValue(value + current - current));
      });
    });

    expect(isPending(result)).toBe(true);
    input.value = 2;
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(isPending(result)).toBe(true);

    resolvers[0]!(10);
    await Promise.resolve();
    expect(isPending(result)).toBe(true);

    resolvers[1]!(20);
    await Promise.resolve();
    expect(result.value).toBe(20);
    expect(isPending(result)).toBe(false);
  });

  it("keeps generators that do not yield synchronous", () => {
    // eslint-disable-next-line require-yield -- This case verifies empty-generator completion.
    const value = $computed(function* () {
      return 21;
    });
    // eslint-disable-next-line require-yield -- This case verifies empty-generator completion.
    const state = $state(function* () {
      return "ready";
    });

    expect(isPending(value)).toBe(false);
    expect(isPending(state)).toBe(false);
    expect(value.value).toBe(21);
    expect(state.value).toBe("ready");
  });

  it("tracks computed dependencies read after a generator yield", async () => {
    const source = $state(1);
    const result = $computed(function* () {
      yield Promise.resolve();
      return source.value * 2;
    });

    expect(isPending(result)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(result.value).toBe(2);

    source.value = 2;
    expect(isPending(result)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(result.value).toBe(4);
  });

  it("supports generator-based async state initializers", async () => {
    const state = $state(function* () {
      yield Promise.resolve();
      return "ready";
    });

    expect(isPending(state)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(state.value).toBe("ready");
    expect(isPending(state)).toBe(false);
  });

  it("cancels an async state initializer when the state is assigned", async () => {
    let finish!: (value: number) => void;
    let signal!: AbortSignal;
    const state = $state((nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<number>(resolveValue => { finish = resolveValue; });
    });

    expect(isPending(state)).toBe(true);
    state.value = 7;
    expect(signal.aborted).toBe(true);
    finish(99);
    await Promise.resolve();

    expect(state.value).toBe(7);
    expect(isPending(state)).toBe(false);
  });

  it("exposes async computed errors and recovers after a dependency changes", async () => {
    const shouldFail = $state(true);
    const result = $computed(() => {
      if (shouldFail.value) return Promise.reject(new Error("async failure"));
      return Promise.resolve(12);
    });

    await Promise.resolve();
    expect(() => result.value).toThrow("async failure");

    shouldFail.value = false;
    await Promise.resolve();
    expect(result.value).toBe(12);
  });

  it("supports async Store roots with pending reads and resolve()", async () => {
    let finish!: (value: { user: { name: string }; rows: number[] }) => void;
    const store = $store(() => new Promise<{ user: { name: string }; rows: number[] }>(
      resolveValue => { finish = resolveValue; },
    ));
    const label = $computed(() => `${store.user.name}:${store.rows.length}`);

    expect(isPending(store)).toBe(true);
    expect(isPending(label)).toBe(true);
    expect(() => store.user).toThrow(PendingReadError);

    const resolved = resolve(store);
    finish({ user: { name: "Ada" }, rows: [1, 2] });
    await expect(resolved).resolves.toBe(store);

    expect(store.user.name).toBe("Ada");
    expect(label.value).toBe("Ada:2");
    store.user.name = "Grace";
    store.rows.push(3);
    expect(label.value).toBe("Grace:3");
    expect(isPending(store)).toBe(false);
  });

  it("rejects async Store roots that do not resolve to plain objects", async () => {
    const store = $store(() => Promise.resolve([1, 2] as unknown as { value: number[] }));
    await Promise.resolve();
    expect(() => store.value).toThrow(/must resolve to a plain object/);
  });

  it("tracks nested plain object and array store reads", () => {
    const state = $store({ user: { name: "Ada" }, rows: [1, 2] });
    const label = $computed(() => `${state.user.name}:${state.rows.length}`);
    expect(label.value).toBe("Ada:2");
    state.user.name = "Grace";
    expect(label.value).toBe("Grace:2");
    state.rows.push(3);
    expect(label.value).toBe("Grace:3");
  });

  it("tracks Map reads, size, insertion, update, and deletion", () => {
    const state = $store(new Map([["count", 1]]));
    const count = $computed(() => state.get("count") ?? 0);
    const size = $computed(() => state.size);

    expect(count.value).toBe(1);
    expect(size.value).toBe(1);
    state.set("count", 2);
    expect(count.value).toBe(2);
    expect(size.value).toBe(1);
    state.set("other", 3);
    expect(size.value).toBe(2);
    state.delete("count");
    expect(count.value).toBe(0);
    expect(size.value).toBe(1);
  });

  it("invalidates Map iterators when an existing value changes", () => {
    const state = $store(new Map([["count", 1]]));
    const entries = $computed(() => [...state].map(([key, value]) => `${key}:${value}`).join(","));

    expect(entries.value).toBe("count:1");
    state.set("count", 2);
    expect(entries.value).toBe("count:2");
  });

  it("runs a computation once for a multi-source Map mutation", () => {
    const state = $store(new Map([["first", 1]]));
    let runs = 0;
    const summary = $computed(() => {
      runs++;
      return `${state.size}:${[...state].length}`;
    });

    expect(summary.value).toBe("1:1");
    expect(runs).toBe(1);
    state.set("second", 2);
    expect(summary.value).toBe("2:2");
    expect(runs).toBe(2);
  });

  it("tracks Set membership and collection size", () => {
    const state = $store(new Set([1]));
    const hasTwo = $computed(() => state.has(2));
    const size = $computed(() => state.size);

    expect(hasTwo.value).toBe(false);
    expect(size.value).toBe(1);
    state.add(2);
    expect(hasTwo.value).toBe(true);
    expect(size.value).toBe(2);
    state.delete(2);
    expect(hasTwo.value).toBe(false);
    expect(size.value).toBe(1);
  });

  it("tracks WeakMap and WeakSet lookups by object key", () => {
    const key = {};
    const values = $store(new WeakMap<object, number>());
    const membership = $store(new WeakSet<object>());
    const value = $computed(() => values.get(key) ?? 0);
    const hasKey = $computed(() => membership.has(key));

    expect(value.value).toBe(0);
    expect(hasKey.value).toBe(false);
    values.set(key, 42);
    membership.add(key);
    expect(value.value).toBe(42);
    expect(hasKey.value).toBe(true);
    values.delete(key);
    membership.delete(key);
    expect(value.value).toBe(0);
    expect(hasKey.value).toBe(false);
  });

  it("unwraps object refs and preserves refs in array slots", () => {
    const count = $state(1);
    const state = $store({ count, rows: [count] });
    const doubled = $computed(() => state.count * 2);

    expect(state.count).toBe(1);
    expect(state.rows[0]).toBe(count);
    expect(doubled.value).toBe(2);
    state.count = 3;
    expect(count.value).toBe(3);
    expect(doubled.value).toBe(6);
    state.rows[0]!.value = 4;
    expect(count.value).toBe(4);
  });

  it("tracks object iteration and array index updates", () => {
    const state = $store<{ first: number; rows: string[]; second?: number }>({ first: 1, rows: ["a"] });
    const keys = $computed(() => Object.keys(state).join(","));
    const item = $computed(() => state.rows[0]);
    expect(keys.value).toBe("first,rows");
    state.second = 2;
    expect(keys.value).toBe("first,rows,second");
    expect(item.value).toBe("a");
    state.rows[0] = "b";
    expect(item.value).toBe("b");
  });

  it("tracks async state initializer dependencies and ignores stale requests", async () => {
    const input = $state(1);
    const resolvers: Array<() => void> = [];
    const signals: AbortSignal[] = [];
    const result = $state((signal: AbortSignal) => {
      signals.push(signal);
      const current = input.value;
      return new Promise<number>(resolveValue => {
        resolvers.push(() => resolveValue(current));
      });
    });

    expect(isPending(result)).toBe(true);
    input.value = 2;
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(isPending(result)).toBe(true);

    resolvers[0]!();
    await Promise.resolve();
    expect(isPending(result)).toBe(true);

    resolvers[1]!();
    await Promise.resolve();
    expect(result.value).toBe(2);
    expect(isPending(result)).toBe(false);

    // A direct write is an override, not a permanent disconnection from
    // the initializer's dependencies.
    result.value = 21;
    expect(result.value).toBe(21);
    input.value = 3;
    expect(signals).toHaveLength(3);
    expect(isPending(result)).toBe(true);
    resolvers[2]!();
    await Promise.resolve();
    expect(result.value).toBe(3);
  });


  it("tracks dependencies in async store initializers and ignores stale requests", async () => {
    const url = $state("/pokemon?page=1");
    const requests: Array<{
      url: string;
      signal: AbortSignal;
      resolve: () => void;
    }> = [];

    const pokeDex = $store((signal: AbortSignal) => {
      const currentUrl = url.value;
      return new Promise<{ requestedUrl: string }>(resolveValue => {
        requests.push({
          url: currentUrl,
          signal,
          resolve: () => resolveValue({ requestedUrl: currentUrl }),
        });
      });
    });

    expect(requests.map(request => request.url)).toEqual(["/pokemon?page=1"]);
    expect(isPending(pokeDex)).toBe(true);

    url.value = "/pokemon?page=2";
    expect(requests.map(request => request.url)).toEqual([
      "/pokemon?page=1",
      "/pokemon?page=2",
    ]);
    expect(requests[0]!.signal.aborted).toBe(true);
    expect(isPending(pokeDex)).toBe(true);

    requests[0]!.resolve();
    await Promise.resolve();
    expect(isPending(pokeDex)).toBe(true);

    requests[1]!.resolve();
    await Promise.resolve();
    expect(pokeDex.requestedUrl).toBe("/pokemon?page=2");
    expect(isPending(pokeDex)).toBe(false);
  });

  it("tracks async store generator dependencies read after a yield", async () => {
    const url = $state("/pokemon?page=1");
    const requests: string[] = [];

    const pokeDex = $store(function* () {
      yield Promise.resolve();
      const currentUrl = url.value;
      requests.push(currentUrl);
      return { requestedUrl: currentUrl };
    });

    expect(isPending(pokeDex)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(pokeDex.requestedUrl).toBe("/pokemon?page=1");
    url.value = "/pokemon?page=2";
    expect(isPending(pokeDex)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(pokeDex.requestedUrl).toBe("/pokemon?page=2");
    expect(requests).toEqual(["/pokemon?page=1", "/pokemon?page=2"]);
  });

});
