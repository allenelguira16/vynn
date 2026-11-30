import { describe, expect, it, vi } from "vitest";

import {
  createComputation,
  execute,
  node,
  track,
} from "../../src/reactivity/graph";

describe("reactivity graph source cleanup", () => {
  it("defers unobserved cleanup while a computation reconciles its dependencies", () => {
    const onUnobserved = vi.fn();
    const source = node(onUnobserved);
    const computation = createComputation(() => {});

    execute(computation, () => track(source));
    execute(computation, () => track(source));

    expect(onUnobserved).not.toHaveBeenCalled();

    computation.dispose();

    expect(onUnobserved).toHaveBeenCalledOnce();
  });

  it("runs source cleanup only after the last observer is removed", () => {
    const onUnobserved = vi.fn();
    const source = node(onUnobserved);
    const first = createComputation(() => {});
    const second = createComputation(() => {});

    execute(first, () => track(source));
    execute(second, () => track(source));

    first.dispose();
    expect(onUnobserved).not.toHaveBeenCalled();

    second.dispose();
    expect(onUnobserved).toHaveBeenCalledOnce();
  });
});
