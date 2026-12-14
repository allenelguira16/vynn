import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { $computed, isAsyncComputed } from "../../src/reactivity/computed";
import { getRenderSlotMetadata } from "../../src/render/render-slot";
import { isPending, isPendingInternal } from "../../src/reactivity/async/pending";
import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../../src/life-cycle/owner";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/computed.ts", () => {
  it("derives a value from state", () => {
    const count = $state(2);
    const doubled = $computed(() => count.value * 2);

    expect(doubled.value).toBe(4);
  });

  it("tracks synchronous computed reads through the fast value path", () => {
    const count = $state(1);
    const doubled = $computed(() => count.value * 2);
    const total = $computed(() => doubled.value + 1);

    expect(total.value).toBe(3);

    count.value = 4;

    expect(total.value).toBe(9);
  });

  it("updates when a dependency changes", () => {
    const count = $state(2);
    const doubled = $computed(() => count.value * 2);

    count.value = 3;

    expect(doubled.value).toBe(6);
  });


  it("reads inherited context without activating its Owner", () => {
    const count = $state(2);
    const [CountProvider, useCount] = createContext<typeof count>();
    const owner = createOwner(null);

    const rendered = runWithOwner(owner, () =>
      CountProvider({ value: count, children: null }),
    );
    const providerSlot = Array.isArray(rendered)
      ? rendered.find((child) => typeof child === "function")
      : undefined;
    if (typeof providerSlot !== "function") {
      throw new Error("Expected the Provider render slot to be present.");
    }

    const providerOwner = getRenderSlotMetadata(providerSlot)?.owner;
    if (!providerOwner) {
      throw new Error("Expected the Provider render slot to capture its Owner.");
    }

    let getterOwner: ReturnType<typeof getOwner> = providerOwner;
    const doubled = runWithOwner(providerOwner, () =>
      $computed(() => {
        getterOwner = getOwner();
        return useCount().value * 2;
      }),
    );

    expect(getterOwner).toBeNull();
    expect(doubled.value).toBe(4);

    count.value = 3;
    expect(doubled.value).toBe(6);

    disposeOwner(owner);
  });
  it("flushes work queued by an initial computed evaluation", async () => {
    const source = $state(false);
    const values: boolean[] = [];
    const stop = $effect(() => {
      values.push(source.value);
    });

    await flushEffects();

    const value = $computed(() => {
      source.value = true;
      return 42;
    });

    expect(value.value).toBe(42);
    await flushEffects();
    expect(values).toEqual([false, true]);
    stop();
  });

  it("only reruns consumers when the derived value changes", async () => {
    const count = $state(2);
    const parity = $computed(() => count.value % 2);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(parity.value);
    });

    await flushEffects();
    count.value = 4;
    await flushEffects();

    expect(values).toEqual([0]);

    count.value = 5;
    await flushEffects();

    expect(values).toEqual([0, 1]);
    stop();
  });

  it("uses custom equality to avoid notifying consumers", async () => {
    const count = $state(1);
    const value = $computed(
      () => ({ parity: count.value % 2 }),
      { equals: (previous, next) => previous.parity === next.parity },
    );
    const seen: { parity: number }[] = [];
    const stop = $effect(() => {
      seen.push(value.value);
    });

    await flushEffects();
    const first = value.value;

    count.value = 3;
    await flushEffects();

    // The computed value refreshes, but an equal result does not rerun consumers.
    expect(value.value).not.toBe(first);
    expect(value.value).toEqual(first);
    expect(seen).toEqual([first]);

    count.value = 4;
    await flushEffects();

    expect(seen.map(item => item.parity)).toEqual([1, 0]);
    stop();
  });

  it("switches to the new dependency and releases the previous one", async () => {
    const useFirst = $state(true);
    const first = $state(1);
    const second = $state(10);
    const selected = $computed(() => useFirst.value ? first.value : second.value);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(selected.value);
    });

    await flushEffects();

    useFirst.value = false;
    await flushEffects();

    first.value = 2;
    await flushEffects();

    second.value = 11;
    await flushEffects();

    useFirst.value = true;
    await flushEffects();

    second.value = 12;
    await flushEffects();

    first.value = 3;
    await flushEffects();

    expect(values).toEqual([1, 10, 11, 2, 3]);
    stop();
  });

  it("updates a diamond-shaped computed graph only after both branches refresh", async () => {
    const count = $state(1);
    const left = $computed(() => count.value * 2);
    const right = $computed(() => count.value * 3);
    const total = $computed(() => left.value + right.value);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(total.value);
    });

    await flushEffects();

    count.value = 2;
    await flushEffects();

    count.value = 3;
    await flushEffects();

    expect(values).toEqual([5, 10, 15]);
    stop();
  });


  it("does not notify consumers when equal values are explicitly allowed", async () => {
    const count = $state(0);
    const parity = $computed(() => count.value % 2, { equals: false });
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(parity.value);
    });

    await flushEffects();
    count.value = 2;
    await flushEffects();

    expect(values).toEqual([0, 0]);
    stop();
  });

  it("recovers after a synchronous getter error", () => {
    const count = $state(0);
    const failure = new Error("computed failed");
    const doubled = $computed(() => {
      if (count.value === 1) throw failure;
      return count.value * 2;
    });

    expect(doubled.value).toBe(0);

    count.value = 1;
    expect(() => doubled.value).toThrow(failure);

    count.value = 2;
    expect(doubled.value).toBe(4);
  });

  it("reports a throwing then getter as a computed error", () => {
    const failure = new Error("then getter failed");
    const thenable = Object.defineProperty({}, "then", {
      get() {
        throw failure;
      },
    }) as PromiseLike<number>;
    const value = $computed(() => thenable);

    expect(() => value.value).toThrow(failure);
  });

  it("does not allocate a hydration refresh for an ownerless synchronous computed", () => {
    const value = $computed(() => 42);

    expect(value).not.toHaveProperty("refresh");
    expect(isPending(value)).toBe(false);
    expect(value.value).toBe(42);
  });

  it("retains the hydration refresh for an ownerless asynchronous computed", () => {
    const value = $computed(() => new Promise<number>(() => {}));

    expect(value).toHaveProperty("refresh");
    // On the SSR test tier, a pending async value is surfaced as a
    // PendingReadError by isPending() after it refreshes the ownerless value.
    expect(() => isPending(value)).toThrow();
    expect(isPendingInternal(value)).toBe(true);
  });

  it("adds an ownerless hydration refresh when a computed later becomes async", () => {
    const shouldSuspend = $state(false);
    const value = $computed(() =>
      shouldSuspend.value ? new Promise<number>(() => {}) : 42,
    );

    expect(value).not.toHaveProperty("refresh");
    expect(value.value).toBe(42);

    shouldSuspend.value = true;

    expect(value).toHaveProperty("refresh");
    expect(isPendingInternal(value)).toBe(true);
  });

  it("evaluates an eligible asynchronous getter only once on its initial run", () => {
    let calls = 0;
    const value = $computed(() => {
      calls++;
      return Promise.resolve(42);
    });

    expect(calls).toBe(1);
    expect(isAsyncComputed(value)).toBe(true);
  });

  it("identifies asynchronous computations", () => {
    const synchronous = $computed(() => 1);
    const asynchronous = $computed(() => new Promise<number>(() => {}));

    expect(isAsyncComputed(synchronous)).toBe(false);
    expect(isAsyncComputed(asynchronous)).toBe(true);
  });


  it("keeps an initialized value readable after its owner is disposed", () => {
    const owner = createOwner(null);
    const value = runWithOwner(owner, () => $computed(() => 42));

    expect(value.value).toBe(42);
    disposeOwner(owner);

    expect(value.value).toBe(42);
  });

  it("preserves the public ref descriptors when reusing computed metadata", () => {
    const value = $computed(() => 42);
    const valueDescriptor = Object.getOwnPropertyDescriptor(value, "value");
    const refSymbol = Object.getOwnPropertySymbols(value).find(
      symbol => symbol.description === "vynn.reactivity.ref",
    );
    const refDescriptor = refSymbol
      ? Object.getOwnPropertyDescriptor(value, refSymbol)
      : undefined;

    expect(valueDescriptor).toEqual({
      configurable: true,
      enumerable: true,
      get: expect.any(Function),
      set: undefined,
    });
    expect(refDescriptor).toEqual({
      configurable: false,
      enumerable: false,
      writable: false,
      value: true,
    });
    expect(Object.keys(value)).toContain("value");
    expect(value.value).toBe(42);
  });

  it("uses the computation shape for pending metadata without a self-reference symbol", () => {
    const value = $computed(() => 42);

    expect(
      Object.getOwnPropertySymbols(value).some(
        symbol => symbol.description === "vynn.computed-pending-state",
      ),
    ).toBe(false);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("does not materialize async-only fields for an owner-backed synchronous computed", () => {
    const owner = createOwner(null);
    const value = runWithOwner(owner, () => $computed(() => 42));

    for (const field of [
      "computedOwner",
      "hydrationResourceID",
      "resourceID",
      "pendingPromise",
      "pendingValue",
      "pendingSource",
      "registerBoundary",
      "refresh",
      "computedError",
      "hydratedValue",
      "controllerSlot",
      "generatorController",
      "cancelGenerator",
      "computedOptions",
    ]) {
      expect(value).not.toHaveProperty(field);
    }

    expect(value.value).toBe(42);
    expect((value as unknown as { hydrationProbeComplete: boolean }).hydrationProbeComplete).toBe(true);

    disposeOwner(owner);
    expect(value.value).toBe(42);
  });

  it("uses the computation itself as a child Owner without a cleanup entry", () => {
    const owner = createOwner(null);
    const value = runWithOwner(owner, () => $computed(() => 42));
    const [entry] = owner.children ?? [];

    expect(entry).toBeDefined();
    expect(entry).toHaveProperty("disposeGraph");
    // The public ref and lifecycle node are the same object.
    expect(entry).toBe(value);
    expect(owner.cleanups).toBeUndefined();

    disposeOwner(owner);
    expect(value.value).toBe(42);
  });

  it("rejects invalid getters and creation inside another computed getter", () => {
    expect(() => $computed(null as never)).toThrow(TypeError);

    const nested = $computed(() => $computed(() => 1).value);

    expect(() => nested.value).toThrow(
      "$computed() cannot be created inside a $computed getter",
    );
  });

  it("rejects entering an already disposed owner before creating a computed", () => {
    const owner = createOwner(null);
    disposeOwner(owner);

    expect(() => runWithOwner(owner, () => $computed(() => 1))).toThrow(
      "Cannot run code inside a disposed Owner.",
    );
  });


  it("reuses stable multi-source dependencies and trims only the stale tail", () => {
    const switchSource = $state(false);
    const first = $state(1);
    const removed = $state(2);
    const shared = $state(3);
    const added = $state(4);
    let runs = 0;

    const total = $computed(() => {
      runs++;
      return switchSource.value
        ? first.value + shared.value + added.value
        : first.value + removed.value + shared.value;
    });

    expect(total.value).toBe(6);
    expect(runs).toBe(1);

    // Same dependency order: the ordered Set fast path should reuse all edges.
    first.value = 10;
    expect(total.value).toBe(15);
    expect(runs).toBe(2);

    // Change the dependency tail: the newly selected edge is linked and the
    // old edge is removed when the execution reconciles.
    switchSource.value = true;
    expect(total.value).toBe(17);
    expect(runs).toBe(3);

    removed.value = 20;
    expect(total.value).toBe(17);
    expect(runs).toBe(3);

    added.value = 8;
    expect(total.value).toBe(21);
    expect(runs).toBe(4);
  });

  it("recovers after an asynchronous computed request rejects", async () => {
    const revision = $state(0);
    const requests: Array<{
      promise: Promise<number>;
      resolve: (value: number) => void;
      reject: (reason: unknown) => void;
    }> = [];

    const value = $computed(() => {
      const currentRevision = revision.value;
      let resolve!: (value: number) => void;
      let reject!: (reason: unknown) => void;
      const promise = new Promise<number>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      requests.push({ promise, resolve, reject });
      return promise.then(result => result + currentRevision);
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(value)).toBe(true);

    const failure = new Error("computed request failed");
    requests[0].reject(failure);
    await flushEffects();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);

    revision.value = 1;
    expect(requests).toHaveLength(2);
    expect(isPendingInternal(value)).toBe(true);

    requests[1].resolve(4);
    await flushEffects();

    expect(value.value).toBe(5);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("reports circular dependencies when a getter starts reading itself", () => {
    const revision = $state(0);
    let shouldRecurse = false;
    const holder: { value?: ReturnType<typeof $computed<number>> } = {};
    const circular = $computed(() => {
      revision.value;
      return shouldRecurse ? holder.value!.value : 1;
    });
    holder.value = circular;

    expect(circular.value).toBe(1);

    shouldRecurse = true;
    revision.value++;

    expect(() => circular.value).toThrow("Circular computed dependency detected.");
  });

});
