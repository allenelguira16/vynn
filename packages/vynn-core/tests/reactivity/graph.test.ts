import { describe, expect, it } from "vitest";

import { getRuntimeContext } from "../../src/runtime/context";
import {
  createComputedNode,
  createComputation,
  execute,
  notify,
  resumeExecution,
  track,
} from "../../src/reactivity/graph";

describe("reactivity graph nodes", () => {
  it("uses one node as both a derived computation and its output source", () => {
    const computed = createComputedNode(() => {}, 0);
    const runs: number[] = [];
    const consumer = createComputation(() => {
      runs.push(1);
    }, 1);

    execute(consumer, () => track(computed));

    expect(computed.firstObserver).toBe(consumer);
    expect(computed.dependencies).toBeUndefined();

    notify(computed);

    expect(runs).toEqual([1]);

    consumer.dispose();
    computed.dispose();
  });

  it("releases disposed callbacks without losing an active execution context", () => {
    const computed = createComputedNode(() => {}, 0);
    const runtimeContext = computed.runtimeContext;
    const execution = execute(computed, current => current);

    computed.dispose();

    expect(computed.callback).toBeUndefined();
    expect(computed.runtimeContext).toBeUndefined();
    expect(execution.runtimeContext).toBe(runtimeContext);

    let resumedContext: ReturnType<typeof getRuntimeContext> | undefined;
    resumeExecution(execution, () => {
      resumedContext = getRuntimeContext();
    });

    expect(resumedContext).toBe(runtimeContext);
  });
});
