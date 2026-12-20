import { describe, expect, it } from "vitest";

import {
  batch,
  cleanup,
  createComputation,
  createSharedParentOwnedComputation,
  createComputedComputation,
  execute,
  executeInitialComputation,
  hasDependency,
  isTracking,
  node,
  notify,
  runComputation,
  resumeExecution,
  setSourceUnobservedHandler,
  track,
  untrack,
  type Computation,
  type Source,
} from "../../src/reactivity/graph";

import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("reactivity dependency storage", () => {
  it("creates computed nodes with the fixed owner and scheduler configuration", () => {
    const owner = createOwner(null);
    const callback = () => {};
    const computation = createComputedComputation(callback, owner);

    expect(computation.parent).toBe(owner);
    expect(computation.priority).toBe(0);
    expect(Object.hasOwn(computation, "priority")).toBe(false);
    expect(computation.callback).toBe(callback);
    expect(owner.children).toContain(computation);
    expect(Object.hasOwn(computation, "run")).toBe(false);
    expect(Object.hasOwn(computation, "invalidate")).toBe(false);
    expect(Object.hasOwn(computation, "dispose")).toBe(false);
    expect(Object.hasOwn(computation, "disposeGraph")).toBe(false);
    expect(computation.firstObserver).toBeUndefined();
    expect(computation.secondObserver).toBeUndefined();

    expect(Object.hasOwn(computation, "onDispose")).toBe(false);

    computation.dispose();

    // Graph-only teardown is guarded by disposed and need not shadow the
    // shared prototype disposer with an own undefined property.
    expect(Object.hasOwn(computation, "disposeGraph")).toBe(false);
    expect(Object.hasOwn(computation, "onDispose")).toBe(false);
    expect(owner.children).not.toContain(computation);
  });

  it("stores null-owner effects with shared lifecycle methods", () => {
    const owner = createOwner(null);
    let observedOwner: unknown;

    const callback = () => {
      observedOwner = getOwner();
    };
    const computation = runWithOwner(owner, () =>
      createComputation(callback, 1, undefined, false, true, true, true),
    );

    expect(computation.parent).toBe(owner);
    expect(computation.priority).toBe(1);
    expect(computation.callback).toBe(callback);
    expect(owner.children).toContain(computation);
    expect(Object.hasOwn(computation, "run")).toBe(false);
    expect(Object.hasOwn(computation, "invalidate")).toBe(false);
    expect(Object.hasOwn(computation, "dispose")).toBe(false);
    expect(Object.hasOwn(computation, "disposeGraph")).toBe(false);

    runWithOwner(owner, () => computation.run());
    expect(observedOwner).toBeNull();
    expect(getOwner()).toBeNull();

    disposeOwner(owner);
    expect(computation.disposed).toBe(true);
    expect(owner.children).toHaveLength(0);
  });

  it("shares immutable parent-owned computation fields on a cached prototype", () => {
    const owner = createOwner(null);
    const callback = () => {};
    const sharedFields = {
      callback,
      priority: 1 as const,
      marker: callback,
    };

    const first = createSharedParentOwnedComputation(sharedFields, owner);
    const second = createSharedParentOwnedComputation(sharedFields, owner);

    expect(first.parent).toBe(owner);
    expect(second.parent).toBe(owner);
    expect(first.callback).toBe(callback);
    expect(second.callback).toBe(callback);
    expect(first.priority).toBe(1);
    expect(Object.hasOwn(first, "callback")).toBe(false);
    expect(Object.hasOwn(first, "priority")).toBe(false);
    expect(Object.hasOwn(first, "marker")).toBe(false);
    expect(Object.getPrototypeOf(first)).toBe(Object.getPrototypeOf(second));
    expect(owner.children).toEqual([first, second]);

    first.dispose();
    second.dispose();
    expect(owner.children).toHaveLength(0);
  });

  it("marks nested graph children for recursive Owner teardown", () => {
    const root = createOwner(null);
    const parent = runWithOwner(root, () => createComputation(() => {}));
    const child = runWithOwner(parent, () => createComputation(() => {}));

    expect(parent.hasLifecycleWork).toBe(true);

    disposeOwner(root);

    expect(parent.disposed).toBe(true);
    expect(child.disposed).toBe(true);
    expect(parent.children).toHaveLength(0);
  });

  it("detaches a homogeneous observer group without scanning sibling computations", () => {
    const owner = createOwner(null);
    const source = node();
    const computations = runWithOwner(owner, () =>
      Array.from({ length: 3 }, () => createComputation(() => track(source))),
    );

    for (const computation of computations) {
      execute(computation, computation.callback);
    }

    expect(source.observers?.length).toBe(3);
    expect(source.observerParent).toBe(owner);

    disposeOwner(owner);

    expect(source.observers).toBeUndefined();
    expect(source.firstObserver).toBeUndefined();
    expect(source.secondObserver).toBeUndefined();
    expect(source.observerParent).toBeUndefined();
  });

  it("keeps mixed-owner subscribers connected when one observer group is disposed", () => {
    const firstOwner = createOwner(null);
    const secondOwner = createOwner(null);
    const source = node();
    let survivingRuns = 0;

    const firstGroup = runWithOwner(firstOwner, () =>
      Array.from({ length: 3 }, () => createComputation(() => track(source))),
    );
    const surviving = runWithOwner(secondOwner, () =>
      createComputation(() => {
        track(source);
        survivingRuns++;
      }, 1),
    );

    for (const computation of firstGroup) {
      execute(computation, computation.callback);
    }
    execute(surviving, surviving.callback);

    expect(source.observers?.length).toBe(4);
    expect(source.observerParent).toBeNull();

    disposeOwner(firstOwner);

    expect(source.observers).toBeUndefined();
    expect(source.firstObserver).toBe(surviving);
    expect(source.secondObserver).toBeUndefined();

    notify(source);
    expect(survivingRuns).toBe(2);

    disposeOwner(secondOwner);
    expect(source.firstObserver).toBeUndefined();
  });


  it("uses the synchronous execution slot and suppresses it inside untrack", () => {
    const source = node();
    let trackingInside = true;
    let trackingAfter = false;
    const computation = createComputation(() => {
      expect(isTracking()).toBe(true);
      untrack(() => {
        trackingInside = isTracking();
        track(source);
      });
      trackingAfter = isTracking();
      track(source);
    });

    execute(computation, computation.callback);

    expect(trackingInside).toBe(false);
    expect(trackingAfter).toBe(true);
    expect(source.firstObserver).toBe(computation);

    computation.dispose();
    expect(source.firstObserver).toBeUndefined();
  });

  it("marks lifecycle work once when attaching computed siblings", () => {
    const owner = createOwner(null);
    const first = createComputedComputation(() => {}, owner, true);
    const children = owner.children;

    expect(children).toEqual([first]);
    expect(owner.hasLifecycleWork).toBe(true);

    const second = createComputedComputation(() => {}, owner, true);

    expect(owner.children).toBe(children);
    expect(children).toEqual([first, second]);
    expect(owner.hasLifecycleWork).toBe(true);

    disposeOwner(owner);
    expect(children).toHaveLength(0);
  });

  it("reuses the computation object as its first execution context", () => {
    const source = node();
    const computation = createComputation(() => track(source));

    execute(computation, computation.callback);

    expect((computation as Computation & { computation?: Computation }).computation)
      .toBeUndefined();
    expect(Object.hasOwn(computation, "computation")).toBe(false);
    expect(Object.hasOwn(computation, "dependencySet")).toBe(false);
    expect((computation as Computation & { executionCallback?: unknown }).executionCallback)
      .toBeUndefined();
    expect(source.firstObserver).toBe(computation);

    computation.dispose();
    expect(source.firstObserver).toBeUndefined();
  });

  it("uses direct callback dispatch when the Owner scope is already established", () => {
    const source = node();
    const computation = createComputedComputation(() => {}, null);

    execute(computation, execution => {
      expect(execution.executionCallback).toBeUndefined();
      track(source);
    }, true);

    expect(Object.hasOwn(computation, "executionCallback")).toBe(false);
    expect(computation.running).toBe(false);
    expect(source.firstObserver).toBe(computation);

    // Re-execution uses a temporary ExecutionContext, but still does not need
    // the generator-resume callback trampoline.
    execute(computation, execution => {
      expect(execution.executionCallback).toBeUndefined();
      track(source);
    }, true);

    expect(computation.running).toBe(false);
    expect(source.firstObserver).toBe(computation);
    computation.dispose();
  });

  it("executes a fresh computation without generic dependency reconciliation", () => {
    const owner = createOwner(null);
    const source = node();
    const computation = createComputedComputation(() => {}, owner);

    executeInitialComputation(computation, execution => {
      expect(execution.computation).toBeUndefined();
      expect(execution as unknown).toBe(computation);
      track(source);
    });

    expect(computation.runID).toBe(1);
    expect(Object.hasOwn(computation, "computation")).toBe(false);
    expect(Object.hasOwn(computation, "executionCallback")).toBe(false);
    expect(source.firstObserver).toBe(computation);
    expect(owner.children).toContain(computation);

    disposeOwner(owner);
    expect(source.firstObserver).toBeUndefined();
  });

  it("retains first-run dependency tracking when a computation resumes", () => {
    const first = node();
    const second = node();
    const computation = createComputedComputation(() => {}, null);

    executeInitialComputation(computation, execution => {
      track(first);
      resumeExecution(execution, () => {
        track(second);
      });
    });

    expect(computation.runID).toBe(1);
    expect(hasDependency(computation, first)).toBe(true);
    expect(hasDependency(computation, second)).toBe(true);
    expect(computation.dependencies).toBe(first);
    expect(computation.secondDependency).toBe(second);
    expect(first.firstObserver).toBe(computation);
    expect(second.firstObserver).toBe(computation);

    computation.dispose();

    expect(first.firstObserver).toBeUndefined();
    expect(second.firstObserver).toBeUndefined();
  });

  it("uses shared prototype methods for parent-owned effect computations", () => {
    const owner = createOwner(null);
    let callbackOwner: unknown;
    const computation = createComputation(
      () => {
        callbackOwner = getOwner();
      },
      1,
      owner,
      false,
      true,
      true,
    );

    expect(owner.children).toContain(computation);
    expect(Object.hasOwn(computation, "disposeGraph")).toBe(false);
    expect(Object.hasOwn(computation, "run")).toBe(false);
    expect(Object.hasOwn(computation, "invalidate")).toBe(false);
    expect(Object.hasOwn(computation, "dispose")).toBe(false);

    runComputation(computation);
    expect(callbackOwner).toBe(owner);

    disposeOwner(owner);
    expect(computation.disposed).toBe(true);
    expect(owner.children).toHaveLength(0);
  });

  it("uses the computation itself as an Owner child", () => {
    const owner = createOwner(null);
    const source = node();
    let activeOwner: unknown;
    const computation = runWithOwner(owner, () =>
      createComputation(() => {
        activeOwner = getOwner();
        track(source);
      }),
    );

    expect(owner.children).toContain(computation);
    expect(owner.cleanups).toBeUndefined();

    execute(computation, computation.callback);
    expect(activeOwner).toBe(computation);
    expect(source.firstObserver).toBe(computation);

    computation.dispose();
    expect(owner.children).not.toContain(computation);
    expect(source.firstObserver).toBeUndefined();
  });

  it("links the first dependency directly before promoting inline dependency slots", () => {
    const first = node();
    const second = node();
    const third = node();
    const computation = createComputation(() => {
      track(first);
      track(second);
      track(third);
    });

    try {
      execute(computation, computation.callback);

      expect(computation.dependencies).toBeInstanceOf(Set);
      expect(computation.dependencies).toEqual(new Set([first, second, third]));
      expect(first.observers ?? new Set([first.firstObserver, first.secondObserver]))
        .toContain(computation);
      expect(second.firstObserver).toBe(computation);
      expect(third.firstObserver).toBe(computation);
    } finally {
      computation.dispose();
    }

    expect(first.observers).toBeUndefined();
    expect(second.firstObserver).toBeUndefined();
    expect(third.firstObserver).toBeUndefined();
  });

  it("links the initial dependency directly and deduplicates repeated reads", () => {
    const source = node();
    const computation = createComputedComputation(() => {}, null);

    executeInitialComputation(computation, () => {
      track(source);
      track(source);
    });

    expect(computation.runID).toBe(1);
    expect(computation.dependencies).toBe(source);
    expect(computation.secondDependency).toBeUndefined();
    expect(source.firstObserver).toBe(computation);
    expect(source.secondObserver).toBeUndefined();
    expect(source.observers).toBeUndefined();

    computation.dispose();
    expect(source.firstObserver).toBeUndefined();
  });

  it("allocates observer slots only while a source is observed", () => {
    const source = node();

    expect(source.firstObserver).toBeUndefined();
    expect(source.secondObserver).toBeUndefined();

    const first = createComputation(() => track(source));
    const second = createComputation(() => track(source));
    const third = createComputation(() => track(source));

    try {
      execute(first, first.callback);
      expect(source.firstObserver).toBe(first);
      expect(source.secondObserver).toBeUndefined();

      execute(second, second.callback);
      expect(source.firstObserver).toBe(first);
      expect(source.secondObserver).toBe(second);

      execute(third, third.callback);
      expect(source.observers).toEqual([first, second, third]);
      expect(source).not.toHaveProperty("firstObserver");
      expect(source).not.toHaveProperty("secondObserver");

      cleanup(third);
      expect(source.observers).toBeUndefined();
      expect(new Set([source.firstObserver, source.secondObserver])).toEqual(
        new Set([first, second]),
      );

      cleanup(first);
      expect(source.firstObserver).toBe(second);
      expect(source.secondObserver).toBeUndefined();

      cleanup(second);
      expect(source.firstObserver).toBeUndefined();
      expect(source.secondObserver).toBeUndefined();
    } finally {
      first.dispose();
      second.dispose();
      third.dispose();
    }
  });

  it("releases a shared observer array once for a disposing computed Owner", () => {
    const source = node();
    const owner = createOwner(null);
    const computations = Array.from({ length: 8 }, () =>
      createComputedComputation(() => track(source), owner),
    );

    for (const computation of computations) {
      execute(computation, computation.callback);
    }

    expect(source.observers).toEqual(computations);
    expect(source.observerParent).toBe(owner);

    disposeOwner(owner);

    expect(computations.every(computation => computation.disposed)).toBe(true);
    expect(source.observers).toBeUndefined();
    expect(source.firstObserver).toBeUndefined();
    expect(source.secondObserver).toBeUndefined();
    expect(source.observerParent).toBeUndefined();

    const nextOwner = createOwner(null);
    const nextComputations = Array.from({ length: 8 }, () =>
      createComputedComputation(() => track(source), nextOwner),
    );
    for (const computation of nextComputations) {
      execute(computation, computation.callback);
    }

    expect(source.observers).toEqual(nextComputations);
    expect(source.observerParent).toBe(nextOwner);
    disposeOwner(nextOwner);
  });

  it("does not duplicate array subscribers when a getter repeats dependencies after Set promotion", () => {
    const shared = node();
    const first = node();
    const second = node();
    const computations = Array.from({ length: 3 }, () =>
      createComputation(() => {
        track(shared);
        track(first);
        track(second);
        track(shared);
        track(first);
        track(second);
      }),
    );

    try {
      for (const computation of computations) {
        execute(computation, computation.callback);
      }

      expect(shared.observers).toEqual(computations);
      expect(first.observers).toEqual(computations);
      expect(second.observers).toEqual(computations);
    } finally {
      for (const computation of computations) computation.dispose();
    }
  });

  it("keeps observers from live Owners when disposing a different Owner group", () => {
    const source = node();
    const disposingOwner = createOwner(null);
    const liveOwner = createOwner(null);
    const disposingGroup = runWithOwner(disposingOwner, () =>
      Array.from({ length: 4 }, () =>
        createComputation(() => track(source)),
      ),
    );
    const liveGroup = runWithOwner(liveOwner, () =>
      Array.from({ length: 4 }, () =>
        createComputation(() => track(source)),
      ),
    );

    for (const computation of [...disposingGroup, ...liveGroup]) {
      execute(computation, computation.callback);
    }

    disposeOwner(disposingOwner);

    expect(source.observers).toEqual(liveGroup);
    expect(liveGroup.every(computation => !computation.disposed)).toBe(true);

    disposeOwner(liveOwner);

    expect(source.observers).toBeUndefined();
    expect(source.firstObserver).toBeUndefined();
    expect(source.secondObserver).toBeUndefined();
  });

  it("queues a shared high-fan-out computation only once per batch", () => {
    const first = node();
    const second = node();
    let runs = 0;
    const computation = createComputation(() => {
      runs++;
      track(first);
      track(second);
    }, 1);

    try {
      execute(computation, computation.callback);
      expect(runs).toBe(1);

      batch(() => {
        notify(first);
        expect(computation.queued).toBeDefined();
        notify(second);
        expect(computation.queued).toBeDefined();
      });

      expect(runs).toBe(2);
      expect(computation.queued).toBeUndefined();
      expect(first.firstObserver).toBe(computation);
      expect(second.firstObserver).toBe(computation);
    } finally {
      computation.dispose();
    }

    expect(first.firstObserver).toBeUndefined();
    expect(second.firstObserver).toBeUndefined();
  });

  it("flushes deferred Store source releases when execution finishes", () => {
    const target = {};
    const first = node(target, "first");
    const second = node(target, "second");
    let useFirst = true;
    const released: Source[] = [];
    const computation = createComputation(() => {
      track(useFirst ? first : second);
    });

    setSourceUnobservedHandler(source => {
      released.push(source);
    });

    try {
      execute(computation, computation.callback);
      useFirst = false;
      execute(computation, computation.callback);

      expect(released).toEqual([first]);
    } finally {
      computation.dispose();
      setSourceUnobservedHandler(undefined);
    }
  });

  it("preserves disposed Owner checks when reusing the current Owner", () => {
    const owner = createOwner(null);
    const computation = runWithOwner(owner, () => createComputation(() => {}));

    runWithOwner(owner, () => {
      disposeOwner(owner);
      expect(() => computation.run()).toThrow(
        "Cannot run code inside a disposed Owner.",
      );
    });

    computation.dispose();
  });

  it("allows computed computations to double as output Sources", () => {
    const output = createComputation(() => {}, 0, undefined, true);
    const downstream = createComputation(() => track(output));

    try {
      execute(downstream, downstream.callback);

      expect(output.firstObserver).toBe(downstream);
      expect(output.secondObserver).toBeUndefined();

      cleanup(downstream);
      expect(output.firstObserver).toBeUndefined();
      expect(output.secondObserver).toBeUndefined();
    } finally {
      downstream.dispose();
      output.dispose();
    }
  });

  it("stores one and two dependencies inline and cleans up both observers", () => {
    const first = node();
    const second = node();
    let readSecond = false;

    const computation = createComputation(() => {
      track(first);
      track(first);

      if (readSecond) {
        track(second);
        track(second);
      }
    });

    try {
      execute(computation, computation.callback);

      expect(computation.dependencies).toBe(first);
      expect(computation.secondDependency).toBeUndefined();
      expect(hasDependency(computation, first)).toBe(true);
      expect(hasDependency(computation, second)).toBe(false);
      expect(first.firstObserver).toBe(computation);

      readSecond = true;
      execute(computation, computation.callback);

      expect(computation.dependencies).toBe(first);
      expect(computation.secondDependency).toBe(second);
      expect(hasDependency(computation, first)).toBe(true);
      expect(hasDependency(computation, second)).toBe(true);
      expect(first.firstObserver).toBe(computation);
      expect(first.secondObserver).toBeUndefined();
      expect(second.firstObserver).toBe(computation);
      expect(second.secondObserver).toBeUndefined();

      cleanup(computation);

      expect(computation.dependencies).toBeUndefined();
      expect(computation.secondDependency).toBeUndefined();
      expect(hasDependency(computation, first)).toBe(false);
      expect(hasDependency(computation, second)).toBe(false);
      expect(first.firstObserver).toBeUndefined();
      expect(first.secondObserver).toBeUndefined();
      expect(second.firstObserver).toBeUndefined();
      expect(second.secondObserver).toBeUndefined();
    } finally {
      computation.dispose();
    }
  });

  it("promotes to a Set only when a computation tracks a third dependency", () => {
    const first = node();
    const second = node();
    const third = node();
    const computation = createComputation(() => {
      track(first);
      track(second);
      track(third);
      track(second);
    });

    try {
      execute(computation, computation.callback);

      expect(computation.dependencies).toBeInstanceOf(Set);
      expect(computation.dependencies).toEqual(new Set([first, second, third]));
      expect(computation.secondDependency).toBeUndefined();
      expect(hasDependency(computation, first)).toBe(true);
      expect(hasDependency(computation, second)).toBe(true);
      expect(hasDependency(computation, third)).toBe(true);

      cleanup(computation);

      expect(computation.dependencies).toBeUndefined();
      expect(computation.secondDependency).toBeUndefined();
      expect(first.firstObserver).toBeUndefined();
      expect(second.firstObserver).toBeUndefined();
      expect(third.firstObserver).toBeUndefined();
    } finally {
      computation.dispose();
    }
  });
  it("reuses the dependency Set when a computation is invalidated", () => {
    const sources = [node(), node(), node(), node()];
    let readFourth = false;
    const computation = createComputation(() => {
      track(sources[0]!);
      track(sources[1]!);
      track(sources[2]!);
      if (readFourth) track(sources[3]!);
    });

    try {
      execute(computation, computation.callback);

      const firstSet = computation.dependencies;
      expect(firstSet).toBeInstanceOf(Set);

      cleanup(computation);
      expect(computation.dependencies).toBeUndefined();
      expect(computation.dependencySet).toBe(firstSet);

      readFourth = true;
      execute(computation, computation.callback);

      // Repeated execution fills the same allocated Set instead of replacing it.
      expect(computation.dependencies).toBe(firstSet);
      expect(computation.dependencies).toEqual(new Set(sources));

      cleanup(computation);
      expect(computation.dependencySet).toBe(firstSet);
    } finally {
      computation.dispose();
    }

    // Disposed computations release their reusable buffer for garbage collection.
    expect(computation.dependencySet).toBeUndefined();
  });

});
