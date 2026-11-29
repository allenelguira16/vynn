import { describe, expect, it, vi } from "vitest";

import {
  createAbortControllerSlot,
  settleAsync,
} from "../../../src/reactivity/async/resource";

describe("reactivity/async/resource.ts", () => {
  it("aborts the previous controller when a new run starts", () => {
    const slot = createAbortControllerSlot();
    const first = slot.start(true)!;

    const second = slot.start(true)!;

    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);

    slot.abort();

    expect(second.signal.aborted).toBe(true);
  });

  it("does not create a controller when cancellation is disabled", () => {
    const slot = createAbortControllerSlot();

    expect(slot.start(false)).toBeUndefined();
  });

  it("only settles the current async run", async () => {
    let current = true;
    const resolve = vi.fn();
    const reject = vi.fn();

    await settleAsync({
      promise: Promise.resolve("ready"),
      isCurrent: () => current,
      resolve,
      reject,
    });

    expect(resolve).toHaveBeenCalledWith("ready");
    expect(reject).not.toHaveBeenCalled();

    current = false;

    await settleAsync({
      promise: Promise.resolve("stale"),
      isCurrent: () => current,
      resolve,
      reject,
    });

    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("forwards rejection from the current async run", async () => {
    const error = new Error("request failed");
    const reject = vi.fn();

    await settleAsync({
      promise: Promise.reject(error),
      isCurrent: () => true,
      resolve: vi.fn(),
      reject,
    });

    expect(reject).toHaveBeenCalledWith(error);
  });

  it("does not let a stale run clear a newer controller", () => {
    const slot = createAbortControllerSlot();
    const first = slot.start(true)!;
    const second = slot.start(true)!;

    slot.finish(first);

    expect(second.signal.aborted).toBe(false);

    slot.abort();

    expect(second.signal.aborted).toBe(true);
  });

  it("ignores stale rejections as well as stale resolutions", async () => {
    let current = true;
    const error = new Error("stale failure");
    const resolve = vi.fn();
    const reject = vi.fn();

    const settlement = settleAsync({
      promise: Promise.reject(error),
      isCurrent: () => current,
      resolve,
      reject,
    });
    current = false;
    await settlement;

    expect(resolve).not.toHaveBeenCalled();
    expect(reject).not.toHaveBeenCalled();
  });

});
