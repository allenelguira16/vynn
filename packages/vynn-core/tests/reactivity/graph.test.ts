import { describe, expect, it, vi } from "vitest";

import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  execute,
  hasDependency,
  isPromiseLike,
  isTracking,
  node,
  notify,
  resumeExecution,
  runComputation,
  setSourceUnobservedHandler,
  track,
  transaction,
  untrack,
} from "../../src/reactivity/graph";

describe("reactivity/graph.ts", () => {
  it("tracks unique dependencies and stores multiple edges in a Set", () => {
    const computation = createComputation(() => {});
    const first = node();
    const second = node();

    const execution = execute(computation, current => {
      expect(isTracking()).toBe(true);
      track(first);
      track(first);
      track(second);
      return current;
    });

    expect(execution.computation).toBe(computation);
    expect(execution.runID).toBe(computation.runID);
    expect(computation.dependencies).toBeInstanceOf(Set);
    expect(hasDependency(computation, first)).toBe(true);
    expect(hasDependency(computation, second)).toBe(true);
    expect(first.firstObserver).toBe(computation);
    expect(second.firstObserver).toBe(computation);

    computation.dispose();
    expect(first.firstObserver).toBeNull();
    expect(second.firstObserver).toBeNull();
  });

  it("ignores reads outside an execution and stale resumed executions", () => {
    const computation = createComputation(() => {});
    const source = node();

    track(source);
    expect(isTracking()).toBe(false);
    expect(hasDependency(computation, source)).toBe(false);

    const stale = execute(computation, current => current);
    execute(computation, () => {});

    resumeExecution(stale, () => {
      expect(isTracking()).toBe(false);
      track(source);
    });

    expect(hasDependency(computation, source)).toBe(false);
    computation.dispose();
  });

  it("collapses observer Sets back to the two-observer representation", () => {
    const source = node();
    const computations = Array.from({ length: 3 }, () => createComputation(() => {}));

    for (const computation of computations) {
      execute(computation, () => track(source));
    }

    expect(source.observers?.size).toBe(3);
    expect(source.firstObserver).toBeNull();
    expect(source.secondObserver).toBeNull();

    computations[2].dispose();

    expect(source.observers).toBeUndefined();
    expect([source.firstObserver, source.secondObserver]).toContain(computations[0]);
    expect([source.firstObserver, source.secondObserver]).toContain(computations[1]);

    computations[1].dispose();
    expect(source.firstObserver ?? source.secondObserver).toBe(computations[0]);
    expect(source.firstObserver === null || source.secondObserver === null).toBe(true);

    computations[0].dispose();
    expect(source.firstObserver).toBeNull();
    expect(source.secondObserver).toBeNull();
  });

  it("releases store sources after a computation stops reading them", () => {
    const target = {};
    const source = node(target, "value");
    const onUnobserved = vi.fn();
    let shouldTrack = true;
    let computation!: ReturnType<typeof createComputation>;

    setSourceUnobservedHandler(onUnobserved);
    computation = createComputation(() => {
      execute(computation, () => {
        if (shouldTrack) track(source);
      });
    });

    runComputation(computation);
    expect(onUnobserved).not.toHaveBeenCalled();

    shouldTrack = false;
    runComputation(computation);

    expect(onUnobserved).toHaveBeenCalledExactlyOnceWith(source);
    computation.dispose();
    setSourceUnobservedHandler(() => {});
  });

  it("untracks reads when explicitly requested", () => {
    const computation = createComputation(() => {});
    const source = node();

    execute(computation, () => {
      untrack(() => track(source));
    });

    expect(hasDependency(computation, source)).toBe(false);
    expect(source.firstObserver).toBeNull();

    computation.dispose();
  });

  it("removes queued work when a computation is disposed inside a batch", () => {
    const source = node();
    let computation!: ReturnType<typeof createComputation>;
    let runs = 0;

    computation = createComputation(() => {
      runs++;
      execute(computation, () => track(source));
    }, 1);

    runComputation(computation);
    expect(runs).toBe(1);

    batch(() => {
      notify(source);
      computation.dispose();
    });

    expect(runs).toBe(1);
  });

  it("continues flushing other computations after one invalidation throws", () => {
    const source = node();
    const failure = new Error("derived invalidation failed");
    let shouldThrow = false;
    let broken!: ReturnType<typeof createComputation>;
    let healthy!: ReturnType<typeof createComputation>;
    let healthyRuns = 0;

    broken = createComputation(() => {
      execute(broken, () => {
        track(source);
        if (shouldThrow) throw failure;
      });
    }, 0);

    healthy = createComputation(() => {
      execute(healthy, () => track(source));
      healthyRuns++;
    }, 1);

    runComputation(broken);
    runComputation(healthy);
    shouldThrow = true;

    expect(() => notify(source)).toThrow(failure);
    expect(healthyRuns).toBe(2);

    broken.dispose();
    healthy.dispose();
  });

  it("deduplicates notifications inside a transaction", () => {
    const source = node();
    let computation!: ReturnType<typeof createComputation>;
    let runs = 0;

    computation = createComputation(() => {
      runs++;
      execute(computation, () => track(source));
    }, 1);

    runComputation(computation);

    transaction(() => {
      notify(source);
      notify(source);
    });

    expect(runs).toBe(2);
    computation.dispose();
  });

  it("rejects execution of disposed computations and recursive execution", () => {
    const disposed = createComputation(() => {});
    disposed.dispose();

    expect(() => execute(disposed, () => {})).toThrow(
      "Cannot execute a disposed reactive computation.",
    );

    const recursive = createComputation(() => {});
    expect(() => execute(recursive, () =>
      execute(recursive, () => {}),
    )).toThrow("Reactive cycle detected while executing a computation.");

    recursive.dispose();
  });

  it("rejects creating reactive primitives inside derived computations", () => {
    const derived = createComputation(() => {}, 0);

    expect(() => execute(derived, () => {
      assertNotInComputedGetter("$state");
    })).toThrow("$state() cannot be created inside a $computed getter");

    derived.dispose();
  });

  it("recognizes object and function thenables without treating primitives as promises", () => {
    const objectThenable = { then() {} };
    const functionThenable = Object.assign(() => {}, { then() {} });

    expect(isPromiseLike(objectThenable)).toBe(true);
    expect(isPromiseLike(functionThenable)).toBe(true);
    expect(isPromiseLike(null)).toBe(false);
    expect(isPromiseLike(undefined)).toBe(false);
    expect(isPromiseLike(1)).toBe(false);
    expect(isPromiseLike("then")).toBe(false);
  });
});
