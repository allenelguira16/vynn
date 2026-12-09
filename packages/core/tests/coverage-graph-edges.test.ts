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

describe("reactive graph internal edge coverage", () => {
  it("deduplicates dependencies, reorders retained links, and detaches unused sources", () => {
    const first = createSource();
    const second = createSource();
    let reverse = false;
    let includeSecond = true;

    const computation = createRenderComputation(() => {
      if (reverse) {
        if (includeSecond) track(second);
        track(first);
      } else {
        track(first);
        if (includeSecond) track(second);
        track(first);
      }
    });

    track(first);
    runComputation(computation);
    expect(first.observers).not.toBeNull();
    expect(second.observers).not.toBeNull();

    reverse = true;
    computation.status = 1;
    runComputation(computation);

    includeSecond = false;
    computation.status = 1;
    runComputation(computation);

    expect(second.observers).toBeNull();
    disposeComputation(computation);
    expect(first.observers).toBeNull();
  });

  it("recovers memo computations after an error and validates unread memo states", () => {
    const failure = new Error("memo failed");
    let shouldFail = true;
    const memo = createMemoComputation(() => {
      if (shouldFail) throw failure;
      return 7;
    });

    runComputation(memo);
    expect(() => readMemo(memo)).toThrow(failure);

    shouldFail = false;
    memo.status = 1;
    runComputation(memo);
    expect(readMemo(memo)).toBe(7);

    const unread = createMemoComputation(() => 1);
    unread.status = 0;
    expect(() => readMemo(unread)).toThrow(/before its first successful evaluation/);

    const effect = createEffectComputation(() => undefined);
    expect(() => readMemo(effect)).toThrow(/Missing memo output source/);
  });

  it("runs effect cleanup on rerun and disposal, and disposes idempotently", () => {
    const source = createSource();
    let cleanups = 0;
    const effect = createEffectComputation(() => {
      track(source);
      return () => { cleanups++; };
    });

    runComputation(effect);
    effect.status = 1;
    runComputation(effect);
    expect(cleanups).toBe(1);

    disposeComputation(effect);
    disposeComputation(effect);
    expect(cleanups).toBe(2);
    expect(source.observers).toBeNull();
  });

  it("restores tracking after untrack and flushes a batch even when its callback throws", () => {
    const source = createSource();
    let runs = 0;
    const computation = createRenderComputation(() => {
      runs++;
      untrack(() => track(createSource()));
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

  it("throws an aggregate error when multiple computations fail during notification", () => {
    const source = createSource();
    let shouldFail = false;

    const first = createRenderComputation(() => {
      track(source);
      if (shouldFail) throw new Error("first failed");
    });
    const second = createRenderComputation(() => {
      track(source);
      if (shouldFail) throw new Error("second failed");
    });

    runComputation(first);
    runComputation(second);
    shouldFail = true;

    expect(() => notify(source)).toThrow(AggregateError);
    disposeComputation(first);
    disposeComputation(second);
  });

  it("rejects circular computations and reports cleanup failures", () => {
    let circular!: ReturnType<typeof createRenderComputation>;
    circular = createRenderComputation(() => runComputation(circular));
    expect(() => runComputation(circular)).toThrow(/Circular reactive computation/);

    const cleanupFailure = new Error("cleanup failed");
    const effect = createEffectComputation(() => () => {
      throw cleanupFailure;
    });
    runComputation(effect);
    expect(() => disposeComputation(effect)).toThrow(cleanupFailure);
  });
});
