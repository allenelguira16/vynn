import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

import {
  flush as solidFlush,
  createMemo as solidCreateMemo,
  createRenderEffect as solidCreateRenderEffect,
  createSignal as solidCreateSignal,
} from "solid-js";
import * as solidRuntime from "solid-js";
import { describe, it } from "vitest";

import * as vynnRuntime from "../.cache/vynn-runtime-bench/runtime.js";
import {
  createOwner,
  disposeOwner,
  getActiveOwner,
  runWithComputedOwnerExecution,
  runWithOwner,
  runWithOwnerExecution,
} from "@vynn/reactivity";
import type { Owner } from "@vynn/reactivity";
import {
  createComputedComputation,
  executeInitialComputation,
  getActiveComputedOwnerScope,
} from "@vynn/reactivity";

type Root<T> = {
  value: T;
  run(callback: () => void): void;
  dispose(): void;
};

type Cell<T> = {
  get(): T;
  set(value: T): void;
};

type ReactiveAdapter = {
  root<T>(factory: () => T): Root<T>;
  signal(initial: number): Cell<number>;
  primitiveSignal(initial: number): unknown;
  readPrimitiveSignal(signal: unknown): number;
  memo(getter: () => number): () => number;
  createMemo(getter: () => number): unknown;
  readMemo(memo: unknown): number;
  withoutOwner<T>(callback: () => T): T;
  effect(callback: () => void): void;
  batch(callback: () => void): void;
  flush(): void;
};

type Fixture = {
  run(): void;
  read(): number;
  expected: number;
  dispose(): void;
};

type Scenario = {
  name: string;
  iterations: number;
  create(adapter: ReactiveAdapter, iterations: number): Fixture;
};

type Measurement = {
  scenario: string;
  iterations: number;
  vynnMedianMs: number;
  solidMedianMs: number;
  vynnP95Ms: number;
  solidP95Ms: number;
  vynnNsPerOperation: number;
  solidNsPerOperation: number;
  vynnToSolidRatio: number;
};

const SAMPLE_COUNT = 15;
const WARMUP_COUNT = 5;
const OBSERVER_COUNT = 1_000;
const SOURCE_COUNT = 1_000;
const SHARED_OBSERVER_SOURCE_COUNT = 16;
const CHAIN_DEPTH = 100;
const TRACKED_READS = 512;
const LIFECYCLE_NODE_COUNT = 1_000;
const PRIMITIVE_SIGNAL_BATCH_SIZE = 10_000;
const CONSTANT_COMPUTED_GETTER = () => 42;

const vynn = vynnRuntime as typeof vynnRuntime & {
  $computed<T>(getter: () => T): { readonly value: T };
  $renderEffect(callback: () => void): () => void;
  $state<T>(initial: T): { value: T };
  batch<T>(callback: () => T): T;
  createOwner(parent: null): unknown;
  disposeOwner(owner: unknown): void;
  runWithOwner<T>(owner: unknown, callback: () => T): T;
  createComputedComputation(
    callback: () => void,
    owner: unknown | null,
    ownerValidated?: boolean,
  ): unknown;
  createComputedComputationObjectLiteralForBenchmark(
    callback: () => void,
    owner: unknown | null,
    ownerValidated?: boolean,
  ): unknown;
};

const solidRuntimeAPI = solidRuntime as unknown as {
  createRoot<T>(factory: (dispose: () => void) => T): T;
  getOwner(): unknown;
  runWithOwner<T>(owner: unknown, callback: () => T): T;
};
const solidCreateRoot = solidRuntimeAPI.createRoot;
const solidGetOwner = solidRuntimeAPI.getOwner;
const solidRunWithOwner = solidRuntimeAPI.runWithOwner;

const vynnAdapter: ReactiveAdapter = {
  root<T>(factory: () => T): Root<T> {
    const owner = vynn.createOwner(null);
    try {
      const value = vynn.runWithOwner(owner, factory);
      return {
        value,
        run: callback => vynn.runWithOwner(owner, callback),
        dispose: () => vynn.disposeOwner(owner),
      };
    } catch (cause) {
      vynn.disposeOwner(owner);
      throw cause;
    }
  },
  signal(initial) {
    const state = vynn.$state(initial);
    return {
      get: () => state.value,
      set: (value) => {
        state.value = value;
      },
    };
  },
  primitiveSignal(initial) {
    return vynn.$state(initial);
  },
  readPrimitiveSignal(signal) {
    return (signal as { readonly value: number }).value;
  },
  memo(getter) {
    const memo = vynn.$computed(getter);
    // Match the Solid adapter's one read wrapper so adapter overhead is equal.
    return () => memo.value;
  },
  createMemo(getter) {
    return vynn.$computed(getter);
  },
  readMemo(memo) {
    return (memo as { readonly value: number }).value;
  },
  withoutOwner(callback) {
    return vynn.runWithOwner(null, callback);
  },
  effect(callback) {
    // Match Solid's callback wrapper rather than giving Vynn a cheaper adapter.
    vynn.$renderEffect(() => {
      callback();
    });
  },
  batch(callback) {
    vynn.batch(callback);
  },
  flush() {
    // Vynn commits synchronous graph updates before the setter returns.
  },
};

const solidAdapter: ReactiveAdapter = {
  root<T>(factory: () => T): Root<T> {
    let value!: T;
    let dispose!: () => void;
    let owner: unknown;
    solidCreateRoot((disposeRoot) => {
      dispose = disposeRoot;
      owner = solidGetOwner();
      value = factory();
    });
    return {
      value,
      run: callback => solidRunWithOwner(owner, callback),
      dispose,
    };
  },
  signal(initial) {
    const [get, set] = solidCreateSignal(initial);
    return { get: () => get(), set: (value) => set(value) };
  },
  primitiveSignal(initial) {
    return solidCreateSignal(initial);
  },
  readPrimitiveSignal(signal) {
    return (signal as readonly [() => number, (value: number) => void])[0]();
  },
  memo(getter) {
    const memo = solidCreateMemo(getter);
    // Match the Vynn adapter's one read wrapper so adapter overhead is equal.
    return () => memo();
  },
  createMemo(getter) {
    return solidCreateMemo(getter);
  },
  readMemo(memo) {
    return (memo as () => number)();
  },
  withoutOwner(callback) {
    return solidRunWithOwner(null, callback);
  },
  effect(callback) {
    solidCreateRenderEffect(() => {
      callback();
      return 0;
    }, () => {});
  },
  batch(callback) {
    // Solid 2 batches writes and drains the graph at the end of flush().
    solidFlush(callback);
  },
  flush() {
    // Drain Solid's queued writes before the next operation or read.
    solidFlush();
  },
};

function createRootFixture(
  adapter: ReactiveAdapter,
  factory: () => Omit<Fixture, "dispose">,
): Fixture {
  const root = adapter.root(factory);
  return { ...root.value, dispose: root.dispose };
}

function createScenarios(): Scenario[] {
  return [
    {
      name: "Unobserved signal writes",
      iterations: 100_000,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          let next = 0;
          return {
            run() {
              source.set(++next);
            },
            read: source.get,
            expected: iterations,
          };
        });
      },
    },
    {
      name: "Untracked signal reads: 512 reads",
      iterations: 2_000,
      create(adapter) {
        const source = adapter.signal(2);
        let observed = 0;

        return {
          run() {
            let total = 0;
            for (let index = 0; index < TRACKED_READS; index++) {
              total += source.get();
            }
            observed = total;
          },
          read: () => observed,
          expected: TRACKED_READS * 2,
          dispose() {},
        };
      },
    },
    {
      name: "Untracked cached computed reads: 512 reads",
      iterations: 2_000,
      create(adapter) {
        const source = adapter.signal(2);
        const derived = adapter.memo(() => source.get() * 2);
        derived();
        let observed = 0;

        return {
          run() {
            let total = 0;
            for (let index = 0; index < TRACKED_READS; index++) {
              total += derived();
            }
            observed = total;
          },
          read: () => observed,
          expected: TRACKED_READS * 4,
          dispose() {},
        };
      },
    },
    {
      name: "Tracked reads: 1 effect × 512 reads",
      iterations: 250,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          let observed = 0;
          let next = 0;

          adapter.effect(() => {
            let total = 0;
            for (let index = 0; index < TRACKED_READS; index++) {
              total += source.get();
            }
            observed = total;
          });

          return {
            run() {
              source.set(++next);
            },
            read: () => observed,
            expected: TRACKED_READS * iterations,
          };
        });
      },
    },
    {
      name: "One source → 1,000 render effects",
      iterations: 20,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          let observed = 0;
          let next = 0;

          for (let index = 0; index < OBSERVER_COUNT; index++) {
            adapter.effect(() => {
              observed += source.get();
            });
          }

          return {
            run() {
              source.set(++next);
            },
            read: () => observed,
            expected: OBSERVER_COUNT * iterations * (iterations + 1) / 2,
          };
        });
      },
    },
    {
      name: "16 shared sources → 1,000 render effects (batched)",
      iterations: 20,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const sources = Array.from(
            { length: SHARED_OBSERVER_SOURCE_COUNT },
            () => adapter.signal(0),
          );
          let observed = 0;
          let next = 0;

          for (let index = 0; index < OBSERVER_COUNT; index++) {
            adapter.effect(() => {
              let total = 0;
              for (const source of sources) total += source.get();
              observed += total;
            });
          }

          return {
            run() {
              const value = ++next;
              adapter.batch(() => {
                for (const source of sources) source.set(value);
              });
            },
            read: () => observed,
            expected: SHARED_OBSERVER_SOURCE_COUNT * OBSERVER_COUNT *
              iterations * (iterations + 1) / 2,
          };
        });
      },
    },
    {
      name: "One source → 1,000 computed values",
      iterations: 20,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          const derived = Array.from(
            { length: OBSERVER_COUNT },
            (_, index) => adapter.memo(() => source.get() + index),
          );
          let next = 0;
          let observed = 0;

          // Initialize every memo and establish its dependency before timing.
          for (const read of derived) observed += read();
          observed = 0;

          return {
            run() {
              source.set(++next);
              adapter.flush();
              let total = 0;
              for (const read of derived) total += read();
              observed = total;
            },
            read: () => observed,
            expected: OBSERVER_COUNT * iterations +
              OBSERVER_COUNT * (OBSERVER_COUNT - 1) / 2,
          };
        });
      },
    },
    {
      name: "1,000 sources → one computed value",
      iterations: 100,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const sources = Array.from(
            { length: SOURCE_COUNT },
            (_, index) => adapter.signal(index),
          );
          const total = adapter.memo(() => {
            let value = 0;
            for (const source of sources) value += source.get();
            return value;
          });

          const initialTotal = total();
          let cursor = 0;

          return {
            run() {
              const source = sources[cursor];
              if (!source) throw new Error("Missing fan-in source.");
              source.set(source.get() + 1);
              adapter.flush();
              cursor = (cursor + 1) % SOURCE_COUNT;
              total();
            },
            read: total,
            expected: initialTotal + iterations,
          };
        });
      },
    },
    {
      name: "100-deep computed chain",
      iterations: 500,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          let read = source.get.bind(source);

          for (let index = 0; index < CHAIN_DEPTH; index++) {
            const previous = read;
            read = adapter.memo(() => previous() + 1);
          }

          let observed = 0;
          adapter.effect(() => {
            observed = read();
          });

          return {
            run() {
              source.set(source.get() + 1);
            },
            read: () => observed,
            expected: CHAIN_DEPTH + iterations,
          };
        });
      },
    },
    {
      name: "Diamond graph: source → 2 memos → memo → effect",
      iterations: 1_000,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(1);
          const left = adapter.memo(() => source.get() * 2);
          const right = adapter.memo(() => source.get() * 3);
          const combined = adapter.memo(() => left() + right());
          let observed = 0;

          adapter.effect(() => {
            observed = combined();
          });

          return {
            run() {
              source.set(source.get() + 1);
            },
            read: () => observed,
            expected: 5 * (iterations + 1),
          };
        });
      },
    },
    {
      name: "Batch 1,000 source writes → one effect",
      iterations: 20,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const sources = Array.from(
            { length: SOURCE_COUNT },
            () => adapter.signal(0),
          );
          let observed = 0;
          let next = 0;

          adapter.effect(() => {
            let total = 0;
            for (const source of sources) total += source.get();
            observed = total;
          });

          return {
            run() {
              const value = ++next;
              adapter.batch(() => {
                for (const source of sources) source.set(value);
              });
            },
            read: () => observed,
            expected: SOURCE_COUNT * iterations,
          };
        });
      },
    },
    {
      name: "Dynamic dependency switching",
      iterations: 2_000,
      create(adapter, iterations) {
        return createRootFixture(adapter, () => {
          const selected = adapter.signal(0);
          const first = adapter.signal(10);
          const second = adapter.signal(20);
          let observed = 0;

          adapter.effect(() => {
            observed = selected.get() === 0 ? first.get() : second.get();
          });

          return {
            run() {
              selected.set(selected.get() === 0 ? 1 : 0);
            },
            read: () => observed,
            expected: iterations % 2 === 0 ? 10 : 20,
          };
        });
      },
    },
    {
      name: "Computed equality suppresses downstream effects",
      iterations: 2_000,
      create(adapter) {
        return createRootFixture(adapter, () => {
          const source = adapter.signal(0);
          const parity = adapter.memo(() => source.get() % 2);
          let effectRuns = 0;

          adapter.effect(() => {
            parity();
            effectRuns++;
          });

          return {
            run() {
              source.set(source.get() + 2);
            },
            read: () => effectRuns,
            expected: 1,
          };
        });
      },
    },
    {
      name: "Create 1,000 adapter cells outside Owner/root (wrappers included)",
      iterations: 20,
      create(adapter, iterations) {
        const groups: Cell<number>[][] = [];
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1) / 2;

        return {
          run() {
            const created = new Array<Cell<number>>(LIFECYCLE_NODE_COUNT);
            for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
              created[index] = adapter.signal(index);
            }
            groups.push(created);
          },
          read() {
            let total = 0;
            for (const group of groups) {
              for (const source of group) total += source.get();
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose() {
            groups.length = 0;
          },
        };
      },
    },
    {
      name: "Create 1,000 signals in an existing root (adapter wrappers included)",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as Cell<number>[][],
        }));
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1) / 2;

        return {
          run() {
            root.run(() => {
              const created = new Array<Cell<number>>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                created[index] = adapter.signal(index);
              }
              root.value.groups.push(created);
            });
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const source of group) total += source.get();
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Direct signal creation: 10,000 values × 5 (no Owner/root or cell wrappers)",
      iterations: 5,
      create(adapter, iterations) {
        const groups: unknown[][] = [];
        const expectedPerBatch = PRIMITIVE_SIGNAL_BATCH_SIZE *
          (PRIMITIVE_SIGNAL_BATCH_SIZE - 1) / 2;

        return {
          run() {
            const created = new Array<unknown>(PRIMITIVE_SIGNAL_BATCH_SIZE);
            for (let index = 0; index < PRIMITIVE_SIGNAL_BATCH_SIZE; index++) {
              created[index] = adapter.primitiveSignal(index);
            }
            groups.push(created);
          },
          read() {
            let total = 0;
            for (const group of groups) {
              for (const signal of group) {
                total += adapter.readPrimitiveSignal(signal);
              }
            }
            return total;
          },
          expected: expectedPerBatch * iterations,
          dispose() {
            groups.length = 0;
          },
        };
      },
    },
    {
      name: "Create + dispose 1,000 empty Owners/roots",
      iterations: 1_000,
      create(adapter, iterations) {
        let created = 0;

        return {
          run() {
            const root = adapter.root(() => 1);
            created += root.value;
            root.dispose();
          },
          read: () => created,
          expected: iterations,
          dispose() {},
        };
      },
    },
    {
      name: "Create 10,000 primitive signals inside an existing Owner (no cell wrappers)",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as unknown[][],
        }));
        const expectedPerBatch = PRIMITIVE_SIGNAL_BATCH_SIZE *
          (PRIMITIVE_SIGNAL_BATCH_SIZE - 1) / 2;

        return {
          run() {
            root.run(() => {
              const created = new Array<unknown>(PRIMITIVE_SIGNAL_BATCH_SIZE);
              for (let index = 0; index < PRIMITIVE_SIGNAL_BATCH_SIZE; index++) {
                created[index] = adapter.primitiveSignal(index);
              }
              root.value.groups.push(created);
            });
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const signal of group) {
                total += adapter.readPrimitiveSignal(signal);
              }
            }
            return total;
          },
          expected: expectedPerBatch * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 10,000 primitive signals inside fresh Owners (creation only)",
      iterations: 5,
      create(adapter, iterations) {
        const roots: Root<unknown[]>[] = [];
        const expectedPerBatch = PRIMITIVE_SIGNAL_BATCH_SIZE *
          (PRIMITIVE_SIGNAL_BATCH_SIZE - 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const signals = new Array<unknown>(PRIMITIVE_SIGNAL_BATCH_SIZE);
              for (let index = 0; index < PRIMITIVE_SIGNAL_BATCH_SIZE; index++) {
                signals[index] = adapter.primitiveSignal(index);
              }
              return signals;
            });
            roots.push(root);
          },
          read() {
            let total = 0;
            for (const root of roots) {
              for (const signal of root.value) {
                total += adapter.readPrimitiveSignal(signal);
              }
            }
            return total;
          },
          expected: expectedPerBatch * iterations,
          dispose() {
            for (const root of roots) root.dispose();
          },
        };
      },
    },
    {
      name: "Create 1,000 signals inside a fresh root (root + adapter wrappers included)",
      iterations: 5,
      create(adapter, iterations) {
        const roots: Root<number>[] = [];
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const sources = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.signal(index),
              );

              let total = 0;
              for (const source of sources) total += source.get();
              return total;
            });

            roots.push(root);
            observed += root.value;
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose() {
            for (const root of roots) root.dispose();
          },
        };
      },
    },
    {
      name: "Create + dispose 1,000 signals",
      iterations: 5,
      create(adapter, iterations) {
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const sources = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.signal(index),
              );

              let total = 0;
              for (const source of sources) total += source.get();
              return total;
            });

            observed += root.value;
            root.dispose();
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose() {},
        };
      },
    },
    {
      name: "Create + read 1,000 dependency-free computed values in an existing root",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as Array<Array<() => number>>,
        }));
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1) / 2;

        return {
          run() {
            root.run(() => {
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.memo(() => index),
              );

              root.value.groups.push(derived);
              let total = 0;
              for (const read of derived) total += read();
              observed += total;
            });
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create + read 1,000 computed values with one reused getter in an existing root",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as Array<Array<() => number>>,
        }));
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT * 42;

        return {
          run() {
            root.run(() => {
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                () => adapter.memo(CONSTANT_COMPUTED_GETTER),
              );

              root.value.groups.push(derived);
              let total = 0;
              for (const read of derived) total += read();
              observed += total;
            });
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (no Owner, reused getter)",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as unknown[][],
        }));
        const expectedPerCycle = LIFECYCLE_NODE_COUNT * 42;

        return {
          run() {
            root.run(() => adapter.withoutOwner(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(CONSTANT_COMPUTED_GETTER);
              }
              root.value.groups.push(derived);
            }));
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (reused getter) in an existing root",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          groups: [] as unknown[][],
        }));
        const expectedPerCycle = LIFECYCLE_NODE_COUNT * 42;

        return {
          run() {
            root.run(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(CONSTANT_COMPUTED_GETTER);
              }
              root.value.groups.push(derived);
            });
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (no Owner, shared source)",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => {
          const source = adapter.signal(42);
          const getter = () => source.get();
          return { getter, groups: [] as unknown[][] };
        });
        const expectedPerCycle = LIFECYCLE_NODE_COUNT * 42;

        return {
          run() {
            root.run(() => adapter.withoutOwner(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(root.value.getter);
              }
              root.value.groups.push(derived);
            }));
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (shared source + reused getter)",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => {
          const source = adapter.signal(42);
          const getter = () => source.get();
          return {
            getter,
            groups: [] as unknown[][],
          };
        });
        const expectedPerCycle = LIFECYCLE_NODE_COUNT * 42;

        return {
          run() {
            root.run(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(root.value.getter);
              }
              root.value.groups.push(derived);
            });
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (no Owner, distinct sources)",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => {
          const sources = Array.from(
            { length: LIFECYCLE_NODE_COUNT },
            (_, index) => adapter.signal(index + 1),
          );
          const getters = sources.map(source => () => source.get());
          return { getters, groups: [] as unknown[][] };
        });
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            root.run(() => adapter.withoutOwner(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(root.value.getters[index]!);
              }
              root.value.groups.push(derived);
            }));
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create 1,000 computed values only (distinct sources + prebuilt getters)",
      iterations: 10,
      create(adapter, iterations) {
        const root = adapter.root(() => {
          const sources = Array.from(
            { length: LIFECYCLE_NODE_COUNT },
            (_, index) => adapter.signal(index + 1),
          );
          const getters = sources.map(source => () => source.get());
          return {
            getters,
            groups: [] as unknown[][],
          };
        });
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            root.run(() => {
              const derived = new Array<unknown>(LIFECYCLE_NODE_COUNT);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                derived[index] = adapter.createMemo(root.value.getters[index]!);
              }
              root.value.groups.push(derived);
            });
          },
          read() {
            let total = 0;
            for (const group of root.value.groups) {
              for (const memo of group) total += adapter.readMemo(memo);
            }
            return total;
          },
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create + read 1,000 computed values over 1,000 distinct sources",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          sources: Array.from(
            { length: LIFECYCLE_NODE_COUNT },
            (_, index) => adapter.signal(index),
          ),
          groups: [] as Array<Array<() => number>>,
        }));
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT - 1);

        return {
          run() {
            root.run(() => {
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.memo(() =>
                  root.value.sources[index]!.get() + index,
                ),
              );

              root.value.groups.push(derived);
              let total = 0;
              for (const read of derived) total += read();
              observed += total;
            });
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create + read 1,000 computed values in an existing root",
      iterations: 5,
      create(adapter, iterations) {
        const root = adapter.root(() => ({
          source: adapter.signal(1),
          groups: [] as Array<Array<() => number>>,
        }));
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            root.run(() => {
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.memo(() => root.value.source.get() + index),
              );

              root.value.groups.push(derived);
              let total = 0;
              for (const read of derived) total += read();
              observed += total;
            });
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose: root.dispose,
        };
      },
    },
    {
      name: "Create + read 1,000 computed values in fresh roots",
      iterations: 5,
      create(adapter, iterations) {
        const roots: Root<number>[] = [];
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const source = adapter.signal(1);
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.memo(() => source.get() + index),
              );

              let total = 0;
              for (const read of derived) total += read();
              return total;
            });

            roots.push(root);
            observed += root.value;
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose() {
            for (const root of roots) root.dispose();
          },
        };
      },
    },
    {
      name: "Dispose 1,000 computed values",
      iterations: 5,
      create(adapter, iterations) {
        const roots = Array.from({ length: iterations }, () =>
          adapter.root(() => {
            const source = adapter.signal(1);
            const derived = Array.from(
              { length: LIFECYCLE_NODE_COUNT },
              (_, index) => adapter.memo(() => source.get() + index),
            );

            let total = 0;
            for (const read of derived) total += read();
            return total;
          }),
        );
        let disposedTotal = 0;

        return {
          run() {
            const root = roots.pop();
            if (!root) throw new Error("Missing computed lifecycle root.");
            disposedTotal += root.value;
            root.dispose();
          },
          read: () => disposedTotal,
          expected: LIFECYCLE_NODE_COUNT *
            (LIFECYCLE_NODE_COUNT + 1) / 2 * iterations,
          dispose() {
            for (const root of roots) root.dispose();
          },
        };
      },
    },
    {
      name: "Create + read + dispose 1,000 computed values",
      iterations: 5,
      create(adapter, iterations) {
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const source = adapter.signal(1);
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => adapter.memo(() => source.get() + index),
              );

              let total = 0;
              for (const read of derived) total += read();
              return total;
            });

            observed += root.value;
            root.dispose();
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose() {},
        };
      },
    },
    {
      name: "Create + read + dispose 1,000 signal/computed pairs",
      iterations: 5,
      create(adapter, iterations) {
        let observed = 0;
        const expectedPerCycle = LIFECYCLE_NODE_COUNT *
          (LIFECYCLE_NODE_COUNT + 1) / 2;

        return {
          run() {
            const root = adapter.root(() => {
              const derived = Array.from(
                { length: LIFECYCLE_NODE_COUNT },
                (_, index) => {
                  const source = adapter.signal(index);
                  return adapter.memo(() => source.get() + 1);
                },
              );

              let total = 0;
              for (const read of derived) total += read();
              return total;
            });

            observed += root.value;
            root.dispose();
          },
          read: () => observed,
          expected: expectedPerCycle * iterations,
          dispose() {},
        };
      },
    },
    {
      name: "Create + dispose 1,000 render effects",
      iterations: 5,
      create(adapter, iterations) {
        let observed = 0;

        return {
          run() {
            const root = adapter.root(() => {
              const source = adapter.signal(1);
              for (let index = 0; index < LIFECYCLE_NODE_COUNT; index++) {
                adapter.effect(() => {
                  observed += source.get();
                });
              }
              return 0;
            });

            root.dispose();
          },
          read: () => observed,
          expected: LIFECYCLE_NODE_COUNT * iterations,
          dispose() {},
        };
      },
    },
  ];
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
}

function percentile95(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)
  ]!;
}

function round(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}

function runSample(
  fixture: Fixture,
  iterations: number,
  context: string,
  adapter: ReactiveAdapter,
): number {
  const start = performance.now();
  for (let index = 0; index < iterations; index++) {
    fixture.run();
    adapter.flush();
  }
  const elapsed = performance.now() - start;

  const actual = fixture.read();
  if (!Object.is(actual, fixture.expected)) {
    fixture.dispose();
    throw new Error(
      context + " produced " + actual + "; expected " + fixture.expected + ".",
    );
  }

  fixture.dispose();
  return elapsed;
}

function profileComputedOwnerScopeSwitch(): {
  count: number;
  warmupSamples: number;
  measuredSamples: number;
  legacyMedianNsPerRun: number;
  sentinelMedianNsPerRun: number;
  sentinelToLegacyRatio: number;
} {
  const count = 100_000;
  const warmupSamples = 5;
  const measuredSamples = 15;
  const owner = { parent: null } as Owner;
  const receiver = { total: 0 };
  const callback = function (this: typeof receiver) {
    this.total++;
  };
  const legacySamples: number[] = [];
  const sentinelSamples: number[] = [];

  for (let sample = 0; sample < warmupSamples + measuredSamples; sample++) {
    const measureLegacy = (): number => runWithOwnerExecution(owner, () => {
      const start = performance.now();
      for (let index = 0; index < count; index++) {
        // Match the previous runInNullOwnerContext implementation exactly:
        // getOwner() check followed by a null Owner transition.
        if (getActiveOwner() === null) callback.call(receiver);
        else runWithOwnerExecution(null, callback, receiver);
      }
      return performance.now() - start;
    });

    const measureSentinel = (): number => runWithOwnerExecution(owner, () => {
      const start = performance.now();
      for (let index = 0; index < count; index++) {
        runWithComputedOwnerExecution(callback, receiver);
      }
      return performance.now() - start;
    });

    const legacyFirst = sample % 2 === 0;
    const legacyElapsed = legacyFirst ? measureLegacy() : measureSentinel();
    const sentinelElapsed = legacyFirst ? measureSentinel() : measureLegacy();

    if (sample >= warmupSamples) {
      legacySamples.push(legacyFirst ? legacyElapsed : sentinelElapsed);
      sentinelSamples.push(legacyFirst ? sentinelElapsed : legacyElapsed);
    }
  }

  const legacyMedian = median(legacySamples);
  const sentinelMedian = median(sentinelSamples);

  return {
    count,
    warmupSamples,
    measuredSamples,
    legacyMedianNsPerRun: round(legacyMedian * 1_000_000 / count, 2),
    sentinelMedianNsPerRun: round(sentinelMedian * 1_000_000 / count, 2),
    sentinelToLegacyRatio: round(sentinelMedian / legacyMedian, 3),
  };
}

function profileComputedScopeDispatch(): {
  count: number;
  warmupSamples: number;
  measuredSamples: number;
  resolverMedianNsPerCheck: number;
  runningFlagMedianNsPerCheck: number;
  runningFlagToResolverRatio: number;
} {
  const count = 100_000;
  const warmupSamples = 5;
  const measuredSamples = 15;
  const samples = {
    resolver: [] as number[],
    runningFlag: [] as number[],
  };

  const measure = (mode: "resolver" | "runningFlag"): number => {
    const owner = createOwner(null);
    let computation!: ReturnType<typeof createComputedComputation>;
    let elapsed = 0;
    let checksum = 0;

    runWithOwner(owner, () => {
      computation = createComputedComputation(() => {
        const start = performance.now();
        for (let index = 0; index < count; index++) {
          const matches = mode === "resolver"
            ? getActiveComputedOwnerScope() === computation
            : computation.running === true;
          if (matches) checksum++;
        }
        elapsed = performance.now() - start;
      });
    });

    executeInitialComputation(computation);

    if (checksum !== count) {
      disposeOwner(owner);
      throw new Error("Computed scope dispatch benchmark lost the active computation.");
    }

    disposeOwner(owner);
    return elapsed;
  };

  for (let sample = 0; sample < warmupSamples + measuredSamples; sample++) {
    const resolverFirst = sample % 2 === 0;
    const first = measure(resolverFirst ? "resolver" : "runningFlag");
    const second = measure(resolverFirst ? "runningFlag" : "resolver");

    if (sample >= warmupSamples) {
      samples.resolver.push((resolverFirst ? first : second) * 1_000_000 / count);
      samples.runningFlag.push((resolverFirst ? second : first) * 1_000_000 / count);
    }
  }

  const resolverMedian = median(samples.resolver);
  const runningFlagMedian = median(samples.runningFlag);

  return {
    count,
    warmupSamples,
    measuredSamples,
    resolverMedianNsPerCheck: round(resolverMedian, 2),
    runningFlagMedianNsPerCheck: round(runningFlagMedian, 2),
    runningFlagToResolverRatio: round(runningFlagMedian / resolverMedian, 3),
  };
}

function profileVynnRawComputedConstruction(): {
  count: number;
  warmupSamples: number;
  measuredSamples: number;
  ownerlessNsPerNode: number;
  ownerAttachedNsPerNode: number;
  incrementalOwnerAttachNsPerNode: number;
} {
  const count = 25_000;
  const warmupSamples = 2;
  const measuredSamples = 7;
  const callback = () => {};
  const samples = {
    ownerless: [] as number[],
    attached: [] as number[],
  };

  for (let sample = 0; sample < warmupSamples + measuredSamples; sample++) {
    for (const mode of ["ownerless", "attached"] as const) {
      const owner = mode === "attached" ? vynn.createOwner(null) : null;
      const nodes = new Array<unknown>(count);
      const start = performance.now();

      for (let index = 0; index < count; index++) {
        nodes[index] = vynn.createComputedComputation(callback, owner, true);
      }

      const elapsed = performance.now() - start;
      if (sample >= warmupSamples) {
        samples[mode].push(elapsed * 1_000_000 / count);
      }

      if (owner) vynn.disposeOwner(owner);
      nodes.length = 0;
    }
  }

  const ownerlessNsPerNode = median(samples.ownerless);
  const ownerAttachedNsPerNode = median(samples.attached);

  return {
    count,
    warmupSamples,
    measuredSamples,
    ownerlessNsPerNode: round(ownerlessNsPerNode, 1),
    ownerAttachedNsPerNode: round(ownerAttachedNsPerNode, 1),
    incrementalOwnerAttachNsPerNode: round(ownerAttachedNsPerNode - ownerlessNsPerNode, 1),
  };
}

describe("Vynn reactivity compared with Solid 2.0.5", () => {
  it(
    "measures signals, dependency graphs, effects, batching, and disposal without DOM work",
    () => {
      const scenarios = createScenarios();
      const measurements: Measurement[] = [];
      let rawComputedConstruction: ReturnType<typeof profileVynnRawComputedConstruction>;
      let computedScopeDispatch: ReturnType<typeof profileComputedScopeDispatch>;
      const computedOwnerScopeSwitch = profileComputedOwnerScopeSwitch();

      for (const scenario of scenarios) {
        const samples = {
          Vynn: [] as number[],
          Solid: [] as number[],
        };
        const pairedRatios: number[] = [];

        for (let sample = 0; sample < WARMUP_COUNT + SAMPLE_COUNT; sample++) {
          const createFirst = sample % 2 === 0
            ? vynnAdapter
            : solidAdapter;
          const createSecond = sample % 2 === 0
            ? solidAdapter
            : vynnAdapter;

          const first = scenario.create(createFirst, scenario.iterations);
          const second = scenario.create(createSecond, scenario.iterations);
          const firstName = createFirst === vynnAdapter ? "Vynn" : "Solid";
          const secondName = createSecond === vynnAdapter ? "Vynn" : "Solid";

          const firstElapsed = runSample(
            first,
            scenario.iterations,
            scenario.name + " (" + firstName + ")",
            createFirst,
          );
          const secondElapsed = runSample(
            second,
            scenario.iterations,
            scenario.name + " (" + secondName + ")",
            createSecond,
          );

          if (sample >= WARMUP_COUNT) {
            samples[firstName].push(firstElapsed);
            samples[secondName].push(secondElapsed);
            pairedRatios.push(
              firstName === "Vynn"
                ? firstElapsed / secondElapsed
                : secondElapsed / firstElapsed,
            );
          }
        }

        const vynnMedian = median(samples.Vynn);
        const solidMedian = median(samples.Solid);

        measurements.push({
          scenario: scenario.name,
          iterations: scenario.iterations,
          vynnMedianMs: round(vynnMedian),
          solidMedianMs: round(solidMedian),
          vynnP95Ms: round(percentile95(samples.Vynn)),
          solidP95Ms: round(percentile95(samples.Solid)),
          vynnNsPerOperation: round(
            vynnMedian * 1_000_000 / scenario.iterations,
            1,
          ),
          solidNsPerOperation: round(
            solidMedian * 1_000_000 / scenario.iterations,
            1,
          ),
          // The median of paired ratios controls for machine-load changes
          // between samples better than dividing two independently sorted medians.
          // >1 means Vynn took longer; <1 means Vynn was faster.
          vynnToSolidRatio: round(median(pairedRatios), 2),
        });
      }

      // Run focused graph/context probes after comparative scenarios so their
      // allocation/GC workload cannot skew the paired runtime measurements.
      computedScopeDispatch = profileComputedScopeDispatch();
      rawComputedConstruction = profileVynnRawComputedConstruction();

      const outputPath = resolve(
        process.cwd(),
        ".cache",
        "reactivity-solid-results.json",
      );
      mkdirSync(resolve(process.cwd(), ".cache"), { recursive: true });
      writeFileSync(
        outputPath,
        JSON.stringify(
          {
            node: process.version,
            solid: "2.0.5",
            environment: "Node.js, Vitest, no DOM",
            warmupSamples: WARMUP_COUNT,
            measuredSamples: SAMPLE_COUNT,
            measurements,
            computedOwnerScopeSwitch,
            computedScopeDispatch,
            rawComputedConstruction,
          },
          null,
          2,
        ),
      );

      console.log(
        "\nReactivity comparison (median time per operation; lower is better)",
      );
      console.table(
        measurements.map((measurement) => ({
          scenario: measurement.scenario,
          iterations: measurement.iterations,
          "Vynn ns/op": measurement.vynnNsPerOperation,
          "Solid ns/op": measurement.solidNsPerOperation,
          "Vynn / Solid": measurement.vynnToSolidRatio,
        })),
      );
      console.log("\nComputed Owner scope execution (same-process paired microbenchmark)");
      console.table([computedOwnerScopeSwitch]);
      console.log("\nComputed scope dispatch (same-process paired microbenchmark)");
      console.table([computedScopeDispatch]);
      console.log("\nVynn raw computed construction (no getter execution)");
      console.table([rawComputedConstruction]);
      console.log("\nDetailed results written to " + outputPath);
      console.log(
        "Vynn $renderEffect is compared with Solid createRenderEffect. " +
          "The workloads contain no DOM operations; setup is excluded except " +
          "in the explicit create/dispose scenarios.",
      );
    },
    180_000,
  );
});
