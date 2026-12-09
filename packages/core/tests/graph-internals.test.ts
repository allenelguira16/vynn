import { describe, expect, it } from "vitest";
import {
  batch,
  createEffectComputation,
  createMemoComputation,
  createRenderComputation,
  createSource,
  disposeComputation,
  notify,
  readMemo,
  runComputation,
  track,
  untrack
} from "../src/reactivity/graph";

describe("reactive graph internals", () => {
  it("tracks dependencies dynamically and removes stale source links", () => {
    const left = createSource();
    const right = createSource();
    let useLeft = true;
    let runs = 0;
    const computation = createRenderComputation(() => {
      runs++;
      track(useLeft ? left : right);
    });

    runComputation(computation);
    expect(runs).toBe(1);

    useLeft = false;
    notify(left);
    expect(runs).toBe(2);

    notify(left);
    expect(runs).toBe(2);

    notify(right);
    expect(runs).toBe(3);
    disposeComputation(computation);
  });

  it("deduplicates repeated reads of one source in an execution", () => {
    const source = createSource();
    let runs = 0;
    const computation = createRenderComputation(() => {
      runs++;
      track(source);
      track(source);
      track(source);
    });

    runComputation(computation);
    notify(source);
    expect(runs).toBe(2);
    disposeComputation(computation);
  });

  it("does not track without an active computation or after disposal", () => {
    const source = createSource();
    track(source);
    const computation = createRenderComputation(() => {});
    runComputation(computation);
    disposeComputation(computation);

    const observer = createRenderComputation(() => track(source));
    runComputation(observer);
    disposeComputation(observer);
    notify(source);
    expect(observer.status).toBe(2);
  });

  it("notifies consumers only when a memo's equality check changes", () => {
    const source = createSource();
    let value = 1;
    const memo = createMemoComputation(() => {
      track(source);
      return value;
    });

    runComputation(memo);
    const seen: number[] = [];
    const consumer = createRenderComputation(() => {
      seen.push(readMemo<number>(memo));
    });
    runComputation(consumer);

    value = 1;
    notify(source);
    expect(seen).toEqual([1]);

    value = 2;
    notify(source);
    expect(seen).toEqual([1, 2]);

    disposeComputation(consumer);
    disposeComputation(memo);
  });

  it("supports memos that always notify even when their value is equal", () => {
    const source = createSource();
    let runs = 0;
    const memo = createMemoComputation(() => {
      track(source);
      return 10;
    }, false);
    runComputation(memo);

    const consumer = createRenderComputation(() => {
      readMemo(memo);
      runs++;
    });
    runComputation(consumer);

    notify(source);
    expect(runs).toBe(2);

    disposeComputation(consumer);
    disposeComputation(memo);
  });

  it("stores memo errors and recovers when a dependency changes", () => {
    const source = createSource();
    let fails = true;
    const memo = createMemoComputation(() => {
      track(source);
      if (fails) throw new Error("memo failed");
      return "recovered";
    });

    expect(() => readMemo(memo)).toThrow("memo failed");
    fails = false;
    notify(source);
    expect(readMemo(memo)).toBe("recovered");
    disposeComputation(memo);
  });

  it("rejects circular computations and skips clean or disposed executions", () => {
    let computation!: ReturnType<typeof createRenderComputation>;
    computation = createRenderComputation(() => runComputation(computation));

    expect(() => runComputation(computation)).toThrow(/Circular reactive computation/);
    const calls = createRenderComputation(() => 42);
    runComputation(calls);
    runComputation(calls);
    expect(calls.status).toBe(0);

    disposeComputation(calls);
    runComputation(calls);
    expect(calls.status).toBe(2);

    disposeComputation(computation);
  });

  it("continues flushing sibling computations and aggregates their errors", () => {
    const source = createSource();
    let fail = false;
    let completed = 0;
    const first = createRenderComputation(() => {
      track(source);
      if (fail) throw new Error("first failed");
    });
    const second = createRenderComputation(() => {
      track(source);
      if (fail) throw new Error("second failed");
      completed++;
    });

    runComputation(first);
    runComputation(second);
    fail = true;

    let caught: unknown;
    try {
      notify(source);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toHaveLength(2);
    expect(completed).toBe(1);

    disposeComputation(first);
    disposeComputation(second);
  });

  it("cleans effect computations on rerun and on disposal", async () => {
    const source = createSource();
    const cleaned: number[] = [];
    let value = 0;
    const effect = createEffectComputation(() => {
      track(source);
      const current = value;
      return () => cleaned.push(current);
    });

    runComputation(effect);
    value = 1;
    notify(source);
    await Promise.resolve();
    expect(cleaned).toEqual([0]);

    disposeComputation(effect);
    disposeComputation(effect);
    expect(cleaned).toEqual([0, 1]);
  });

  it("unlinks a computation even when its disposal cleanup throws", () => {
    const source = createSource();
    let runs = 0;
    const computation = createEffectComputation(() => {
      track(source);
      runs++;
      return () => { throw new Error("cleanup failed"); };
    });
    runComputation(computation);

    expect(() => disposeComputation(computation)).toThrow("cleanup failed");
    notify(source);
    expect(runs).toBe(1);
    expect(computation.status).toBe(2);
  });

  it("flushes batched notifications even when the transaction callback throws", () => {
    const source = createSource();
    let runs = 0;
    const computation = createRenderComputation(() => {
      runs++;
      track(source);
    });
    runComputation(computation);

    expect(() => batch(() => {
      notify(source);
      throw new Error("batch callback failed");
    })).toThrow("batch callback failed");

    expect(runs).toBe(2);
    disposeComputation(computation);
  });

  it("restores the active computation when an untracked callback throws", () => {
    const source = createSource();
    let runs = 0;
    const computation = createRenderComputation(() => {
      runs++;
      try {
        untrack(() => {
          throw new Error("untrack failed");
        });
      } catch {}
      track(source);
    });

    runComputation(computation);
    notify(source);
    expect(runs).toBe(2);
    disposeComputation(computation);
  });
});
