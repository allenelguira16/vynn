import { describe, expect, it } from "vitest";

import {
  cleanup,
  createComputation,
  execute,
  hasDependency,
  node,
  track,
} from "../../src/reactivity/graph";

import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("reactivity dependency storage", () => {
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
      expect(output.secondObserver).toBeNull();

      cleanup(downstream);
      expect(output.firstObserver).toBeNull();
      expect(output.secondObserver).toBeNull();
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
      expect(first.secondObserver).toBeNull();
      expect(second.firstObserver).toBe(computation);
      expect(second.secondObserver).toBeNull();

      cleanup(computation);

      expect(computation.dependencies).toBeUndefined();
      expect(computation.secondDependency).toBeUndefined();
      expect(hasDependency(computation, first)).toBe(false);
      expect(hasDependency(computation, second)).toBe(false);
      expect(first.firstObserver).toBeNull();
      expect(first.secondObserver).toBeNull();
      expect(second.firstObserver).toBeNull();
      expect(second.secondObserver).toBeNull();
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
      expect(first.firstObserver).toBeNull();
      expect(second.firstObserver).toBeNull();
      expect(third.firstObserver).toBeNull();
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
