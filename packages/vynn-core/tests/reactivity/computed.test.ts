import { describe, expect, it } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { $computed, isAsyncComputed } from "../../src/reactivity/computed";
import { isPendingInternal } from "../../src/reactivity/async/pending";
import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { isRef, isWritableRef } from "../../src/reactivity/ref";
import { createOwner, disposeOwner, getOwner, runWithOwner, type Owner } from "../../src/life-cycle/owner";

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

    runWithOwner(owner, () => {
      CountProvider({ value: count, children: null });
    });

    let getterOwner: ReturnType<typeof getOwner> = owner;
    const doubled = runWithOwner(owner, () =>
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

  it("identifies asynchronous computations", () => {
    const synchronous = $computed(() => 1);
    const asynchronous = $computed(() => new Promise<number>(() => {}));

    expect(isAsyncComputed(synchronous)).toBe(false);
    expect(isAsyncComputed(asynchronous)).toBe(true);
  });

  it("returns the computed graph node as a readonly ref without a wrapper", () => {
    const value = $computed(() => 42);

    expect(isRef(value)).toBe(true);
    expect(isWritableRef(value)).toBe(false);
    expect("subscribers" in value).toBe(true);

    const descriptor = Object.getOwnPropertyDescriptor(value, "value");
    expect(descriptor?.get).toBeTypeOf("function");
    expect(descriptor?.enumerable).toBe(true);
    expect(descriptor?.configurable).toBe(false);
    expect(value.value).toBe(42);
  });

  it("keeps an initialized value readable after its owner is disposed", () => {
    const owner = createOwner(null);
    const value = runWithOwner(owner, () => $computed(() => 42));

    expect(value.value).toBe(42);
    expect(owner.firstChild).toBe(value);
    expect((value as unknown as Owner).parent).toBe(owner);

    disposeOwner(owner);

    expect(value.value).toBe(42);
    expect(owner.firstChild).toBeNull();
    expect(owner.lastChild).toBeNull();
    expect((value as unknown as Owner).parent).toBeNull();
  });

  it("rejects invalid getters and creation inside another computed getter", () => {
    expect(() => $computed(null as never)).toThrow(TypeError);

    const nested = $computed(() => $computed(() => 1).value);

    expect(() => nested.value).toThrow(
      "$computed() cannot be created inside a $computed getter",
    );
  });

  it("rejects creation inside an already disposed owner", () => {
    const owner = createOwner(null);
    disposeOwner(owner);

    expect(() => runWithOwner(owner, () => $computed(() => 1))).toThrow(
      "Cannot create a computed value inside a disposed owner.",
    );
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

  it("streams AsyncIterable yields and retains the last value after completion", async () => {
    let resolveSecond!: (step: IteratorResult<number>) => void;
    let secondRequested = false;
    let completed = false;
    const stream: AsyncIterable<number> = {
      [Symbol.asyncIterator]() {
        let index = 0;
        return {
          next() {
            index++;
            if (index === 1) return Promise.resolve({ done: false, value: 1 });
            if (index === 2) {
              secondRequested = true;
              return new Promise<IteratorResult<number>>(resolve => { resolveSecond = resolve; });
            }
            completed = true;
            return Promise.resolve({ done: true, value: undefined });
          },
          return() {
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };

    const value = $computed(() => stream);
    const seen: number[] = [];
    const stop = $effect(() => {
      try {
        seen.push(value.value);
      } catch {
        // The stream has not yielded its initial value yet.
      }
    });

    expect(isPendingInternal(value)).toBe(true);
    for (let index = 0; index < 10; index++) await Promise.resolve();
    expect(value.value).toBe(1);
    expect(isPendingInternal(value)).toBe(false);
    expect(secondRequested).toBe(true);

    resolveSecond({ done: false, value: 2 });
    for (let index = 0; index < 10; index++) await Promise.resolve();

    expect(value.value).toBe(2);
    expect(isPendingInternal(value)).toBe(false);
    expect(completed).toBe(true);
    expect(seen).toEqual([1, 2]);
    stop();
  });

  it("retains stream dependencies across yields and closes a superseded stream", async () => {
    const revision = $state(0);
    let resolveThird!: (step: IteratorResult<number>) => void;
    let thirdRequested = false;
    let closeCount = 0;

    const value = $computed(() => {
      const currentRevision = revision.value;
      if (currentRevision > 0) return 99;

      const stream: AsyncIterable<number> = {
        [Symbol.asyncIterator]() {
          let index = 0;
          return {
            next() {
              index++;
              if (index === 1) return Promise.resolve({ done: false, value: 1 });
              if (index === 2) return Promise.resolve({ done: false, value: 2 });
              if (index === 3) {
                thirdRequested = true;
                return new Promise<IteratorResult<number>>(resolve => { resolveThird = resolve; });
              }
              return Promise.resolve({ done: true, value: undefined });
            },
            return() {
              closeCount++;
              return Promise.resolve({ done: true, value: undefined });
            },
          };
        },
      };
      return stream;
    });

    expect(isPendingInternal(value)).toBe(true);
    for (let index = 0; index < 12; index++) await Promise.resolve();
    expect(value.value).toBe(2);
    expect(thirdRequested).toBe(true);

    revision.value = 1;
    expect(value.value).toBe(99);
    expect(closeCount).toBe(1);

    resolveThird({ done: false, value: 3 });
    for (let index = 0; index < 10; index++) await Promise.resolve();
    expect(value.value).toBe(99);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("surfaces an AsyncIterable rejection after the last committed yield", async () => {
    const failure = new Error("stream failed");
    const stream: AsyncIterable<number> = {
      [Symbol.asyncIterator]() {
        let index = 0;
        return {
          next() {
            index++;
            return index === 1
              ? Promise.resolve({ done: false, value: 5 })
              : Promise.reject(failure);
          },
          return() {
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };

    const value = $computed(() => stream);
    for (let index = 0; index < 12; index++) await Promise.resolve();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);
  });

  it("turns malformed AsyncIterator results into computed errors", async () => {
    let index = 0;
    let closeCount = 0;
    const stream: AsyncIterable<number> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            index++;
            if (index === 1) {
              return Promise.resolve({ done: false, value: 5 });
            }
            return Promise.resolve(null as unknown as IteratorResult<number>);
          },
          return() {
            closeCount++;
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };

    const value = $computed(() => stream);
    for (let step = 0; step < 12; step++) await Promise.resolve();

    expect(closeCount).toBe(1);
    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(
      "AsyncIterator.next() must resolve to an iterator result object.",
    );
  });

  it("closes an AsyncIterable when its owning Owner is disposed", async () => {
    const owner = createOwner(null);
    let closeCount = 0;
    const value = runWithOwner(owner, () => $computed((): AsyncIterable<number> => ({
      [Symbol.asyncIterator]() {
        return {
          next() {
            return new Promise<IteratorResult<number>>(() => {});
          },
          return() {
            closeCount++;
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    })));

    expect(isPendingInternal(value)).toBe(true);
    disposeOwner(owner);
    expect(closeCount).toBe(1);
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
