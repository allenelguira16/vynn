import { describe, expect, it } from "vitest";

import {
  createComputation,
  execute,
  node,
  track,
} from "../../src/reactivity/graph";

describe("reactivity/graph.ts", () => {
  it("reuses dependency storage after clearing stale dependencies", () => {
    const base = node();
    const first = node();
    const second = node();
    const computation = createComputation(() => {});

    const run = (additional?: typeof first) => execute(computation, () => {
      track(base);
      if (additional) track(additional);
    });

    run(first);

    const dependencies = computation.dependencies;
    expect(dependencies).toBeInstanceOf(Set);
    const reusableSet = dependencies as Set<typeof base>;
    expect(reusableSet).toEqual(new Set([base, first]));

    run();

    expect(computation.dependencies).toBe(base);
    expect(reusableSet.size).toBe(0);
    expect(first.firstObserver).toBeNull();

    run(second);

    expect(computation.dependencies).toBe(reusableSet);
    expect(reusableSet).toEqual(new Set([base, second]));
    expect(second.firstObserver).toBe(computation);
    expect(base.firstObserver).toBe(computation);

    computation.dispose();

    expect(reusableSet.size).toBe(0);
    expect(base.firstObserver).toBeNull();
    expect(second.firstObserver).toBeNull();
  });
});
