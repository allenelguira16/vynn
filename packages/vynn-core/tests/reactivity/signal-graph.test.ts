import { describe, expect, it, vi } from "vitest";

import {
  batch,
  createComputation,
  createSignalNode,
  execute,
  hasDependency,
  node,
  notify,
  readSignal,
  runComputation,
  track,
  untrack,
  writeSignal,
  type Source,
} from "../../src/reactivity/signal-graph";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function getObserverCount(source: Source): number {
  if (source.observers) return source.observers.length;
  return Number(source.firstObserver !== null) + Number(source.secondObserver !== null);
}

function createTrackedComputation(
  callback: () => unknown,
  priority: 0 | 1 | 2 = 0,
): ReturnType<typeof createComputation> {
  let computation!: ReturnType<typeof createComputation>;
  computation = createComputation(() => {
    execute(computation, () => {
      callback();
    });
  }, priority);
  return computation;
}

describe("reactivity/signal-graph.ts", () => {
  it("reads and writes signal values", () => {
    const count = createSignalNode(1);

    expect(readSignal(count)).toBe(1);
    expect(writeSignal(count, 2)).toBe(2);
    expect(readSignal(count)).toBe(2);
  });

  it("uses equality to avoid notifying observers for unchanged values", () => {
    const count = createSignalNode(1);
    const observer = vi.fn(() => {
      readSignal(count);
    });

    const computation = createTrackedComputation(observer, 0);
    runComputation(computation);

    writeSignal(count, 1);

    expect(observer).toHaveBeenCalledTimes(1);
    computation.dispose();
  });

  it("notifies multiple observers through linked subscriptions", () => {
    const count = createSignalNode(0);
    const first = vi.fn(() => readSignal(count));
    const second = vi.fn(() => readSignal(count));

    const firstComputation = createTrackedComputation(first, 0);
    const secondComputation = createTrackedComputation(second, 0);

    runComputation(firstComputation);
    runComputation(secondComputation);

    expect(getObserverCount(count)).toBe(2);

    writeSignal(count, 1);

    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);

    firstComputation.dispose();
    secondComputation.dispose();
    expect(getObserverCount(count)).toBe(0);
  });

  it("subscribes only once when a computation reads the same source repeatedly", () => {
    const count = createSignalNode(1);
    const computation = createTrackedComputation(() => {
      readSignal(count);
      readSignal(count);
      readSignal(count);
    }, 0);

    runComputation(computation);

    expect(getObserverCount(count)).toBe(1);

    computation.dispose();
    expect(getObserverCount(count)).toBe(0);
  });

  it("switches dynamic dependencies and releases obsolete subscriptions", () => {
    const chooseFirst = createSignalNode(true);
    const first = createSignalNode("first");
    const second = createSignalNode("second");
    const values: string[] = [];

    const computation = createTrackedComputation(() => {
      values.push(readSignal(chooseFirst) ? readSignal(first) : readSignal(second));
    }, 0);

    runComputation(computation);
    expect(values).toEqual(["first"]);
    expect(getObserverCount(first)).toBe(1);
    expect(getObserverCount(second)).toBe(0);

    writeSignal(chooseFirst, false);

    expect(values).toEqual(["first", "second"]);
    expect(getObserverCount(first)).toBe(0);
    expect(getObserverCount(second)).toBe(1);

    writeSignal(first, "unused");
    expect(values).toEqual(["first", "second"]);

    writeSignal(second, "updated");
    expect(values).toEqual(["first", "second", "updated"]);

    computation.dispose();
    expect(getObserverCount(chooseFirst)).toBe(0);
    expect(getObserverCount(second)).toBe(0);
  });

  it("batches nested writes into one synchronous observer execution", () => {
    const first = createSignalNode(0);
    const second = createSignalNode(0);
    const values: number[] = [];

    const computation = createTrackedComputation(() => {
      values.push(readSignal(first) + readSignal(second));
    }, 0);

    runComputation(computation);

    batch(() => {
      writeSignal(first, 1);
      batch(() => {
        writeSignal(first, 2);
        writeSignal(second, 3);
      });
      writeSignal(first, 4);
    });

    expect(values).toEqual([0, 7]);
    computation.dispose();
  });

  it("does not subscribe to sources read under untrack", () => {
    const tracked = createSignalNode(1);
    const untracked = createSignalNode(10);
    const values: number[] = [];

    const computation = createTrackedComputation(() => {
      values.push(readSignal(tracked) + untrack(() => readSignal(untracked)));
    }, 0);

    runComputation(computation);

    writeSignal(untracked, 20);
    expect(values).toEqual([11]);

    writeSignal(tracked, 2);
    expect(values).toEqual([11, 22]);

    computation.dispose();
  });

  it("runs derived and render computations before normal effects", async () => {
    const count = createSignalNode(0);
    const order: string[] = [];

    const derived = createTrackedComputation(() => {
      order.push(`derived:${readSignal(count)}`);
    }, 0);
    const render = createTrackedComputation(() => {
      order.push(`render:${readSignal(count)}`);
    }, 1);
    const effect = createTrackedComputation(() => {
      order.push(`effect:${readSignal(count)}`);
    }, 2);

    runComputation(derived);
    runComputation(render);
    runComputation(effect);

    writeSignal(count, 1);
    expect(order).toEqual([
      "derived:0",
      "render:0",
      "effect:0",
      "derived:1",
      "render:1",
    ]);

    await flushEffects();
    expect(order.at(-1)).toBe("effect:1");

    derived.dispose();
    render.dispose();
    effect.dispose();
  });

  it("reruns a computation when it invalidates itself while running", () => {
    const count = createSignalNode(0);
    const values: number[] = [];

    const computation = createTrackedComputation(() => {
      const current = readSignal(count);
      values.push(current);
      if (current === 1) writeSignal(count, 2);
    }, 1);

    runComputation(computation);
    writeSignal(count, 1);

    expect(values).toEqual([0, 1, 2]);
    computation.dispose();
  });

  it("removes queued work when a computation is disposed", async () => {
    const count = createSignalNode(0);
    const observer = vi.fn(() => readSignal(count));
    const computation = createTrackedComputation(observer, 2);

    runComputation(computation);
    writeSignal(count, 1);
    computation.dispose();
    await flushEffects();

    expect(observer).toHaveBeenCalledTimes(1);
    expect(getObserverCount(count)).toBe(0);
  });

  it("tracks and detaches high-fan-out observers through reverse indexes", () => {
    const count = createSignalNode(0);
    const observed: number[][] = [];
    const computations = Array.from({ length: 5 }, (_, index) => {
      const values: number[] = [];
      observed.push(values);
      return createTrackedComputation(() => {
        values.push(readSignal(count) + index);
      }, 0);
    });

    for (const computation of computations) runComputation(computation);
    expect(getObserverCount(count)).toBe(5);

    writeSignal(count, 1);
    expect(observed.map(values => values.length)).toEqual([2, 2, 2, 2, 2]);

    computations[1].dispose();
    computations[3].dispose();
    expect(getObserverCount(count)).toBe(3);

    writeSignal(count, 2);
    expect(observed.map(values => values.length)).toEqual([3, 2, 3, 2, 3]);

    computations[0].dispose();
    computations[2].dispose();
    computations[4].dispose();
    expect(getObserverCount(count)).toBe(0);
  });

  it("updates reverse indexes when a computation observes multiple high-fan-out sources", () => {
    const first = createSignalNode(0);
    const second = createSignalNode(0);
    const firstObservers = Array.from({ length: 3 }, () =>
      createTrackedComputation(() => readSignal(first), 0),
    );
    const secondObservers = Array.from({ length: 3 }, () =>
      createTrackedComputation(() => readSignal(second), 0),
    );
    let combinedRuns = 0;
    const combined = createTrackedComputation(() => {
      combinedRuns++;
      readSignal(first);
      readSignal(second);
    }, 0);

    for (const computation of firstObservers) runComputation(computation);
    for (const computation of secondObservers) runComputation(computation);
    runComputation(combined);

    expect(getObserverCount(first)).toBe(4);
    expect(getObserverCount(second)).toBe(4);

    firstObservers[1].dispose();
    secondObservers[0].dispose();

    writeSignal(first, 1);
    writeSignal(second, 1);

    expect(combinedRuns).toBe(3);
    expect(getObserverCount(first)).toBe(3);
    expect(getObserverCount(second)).toBe(3);

    for (const computation of firstObservers) computation.dispose();
    for (const computation of secondObservers) computation.dispose();
    combined.dispose();

    expect(getObserverCount(first)).toBe(0);
    expect(getObserverCount(second)).toBe(0);
  });

  it("removes queued work when a computation is refreshed directly", async () => {
    const count = createSignalNode(0);
    let executions = 0;
    const computation = createTrackedComputation(() => {
      executions++;
      readSignal(count);
    }, 2);

    runComputation(computation);
    expect(executions).toBe(1);

    writeSignal(count, 1);
    runComputation(computation);

    expect(executions).toBe(2);
    await flushEffects();
    expect(executions).toBe(2);

    computation.dispose();
  });

  it("does not track reads after disposal", () => {
    const count = createSignalNode(0);
    const computation = createTrackedComputation(() => readSignal(count), 0);

    runComputation(computation);
    computation.dispose();

    expect(() => runComputation(computation)).not.toThrow();
    expect(getObserverCount(count)).toBe(0);
  });

  it("preserves the existing Source/Computation tracking contract", () => {
    const source = node();
    let computation!: ReturnType<typeof createComputation>;
    let executions = 0;

    computation = createComputation(() => {
      execute(computation, () => {
        executions++;
        track(source);
      });
    }, 0);

    runComputation(computation);
    expect(hasDependency(computation, source)).toBe(true);

    notify(source);
    expect(executions).toBe(2);

    computation.dispose();
    expect(hasDependency(computation, source)).toBe(false);
  });

  it("preserves the callback error while flushing batched work", () => {
    const count = createSignalNode(0);
    const observer = createTrackedComputation(() => {
      readSignal(count);
    }, 0);
    runComputation(observer);

    const failure = new Error("batch callback failed");
    expect(() => batch(() => {
      writeSignal(count, 1);
      throw failure;
    })).toThrow(failure);

    observer.dispose();
  });
});
