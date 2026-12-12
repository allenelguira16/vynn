import { describe, expect, it } from "vitest";

import {
  cleanup,
  createComputation,
  execute,
  hasDependency,
  node,
  track,
} from "../../src/reactivity/graph";

describe("reactivity dependency storage", () => {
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
});
