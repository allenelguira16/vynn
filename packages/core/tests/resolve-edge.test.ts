import { describe, expect, it } from "vitest";
import { $state } from "../src/reactivity/state";
import { $store } from "../src/reactivity/store";
import { createSource } from "../src/reactivity/graph";
import { registerPendingState, getPendingPromise, isPending } from "../src/reactivity/async/pending";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import { resolve } from "../src/reactivity/async/resolve";

describe("resolve() edge cases", () => {
  it("resolves getter results and plain reactive stores", async () => {
    await expect(resolve(() => 42)).resolves.toBe(42);
    const store = $store({ user: { name: "Ada" } });
    await expect(resolve(store)).resolves.toBe(store);
  });

  it("resolves a writable state ref and rejects unsupported inputs", async () => {
    const value = $state("ready");
    await expect(resolve(value)).resolves.toBe("ready");
    await expect(resolve(null as never)).rejects.toThrow(/expects a ref/);
    await expect(resolve(42 as never)).rejects.toThrow(/expects a ref/);
  });

  it("propagates ordinary getter and Promise rejections", async () => {
    await expect(resolve(() => {
      throw new Error("getter failed");
    })).rejects.toThrow("getter failed");

    await expect(resolve(() => Promise.reject(new Error("request failed"))))
      .rejects.toThrow("request failed");
  });

  it("retries a getter after a pending read settles", async () => {
    let ready = false;
    let finish!: () => void;
    const pending = new Promise<void>(resolvePromise => { finish = resolvePromise; });
    let reads = 0;

    const result = resolve(() => {
      reads++;
      if (!ready) throw new NotReadyError(pending);
      return "loaded";
    });

    ready = true;
    finish();
    await expect(result).resolves.toBe("loaded");
    expect(reads).toBe(2);
  });

  it("follows a chain of NotReadyError promises", async () => {
    let ready = false;
    let finishOuter!: (error: NotReadyError) => void;
    let finishInner!: () => void;
    const inner = new Promise<void>(resolvePromise => { finishInner = resolvePromise; });
    const outer = new Promise<never>((_, reject) => {
      finishOuter = error => reject(error);
    });

    const result = resolve(() => {
      if (!ready) throw new NotReadyError(outer);
      return "done";
    });

    finishOuter(new NotReadyError(inner));
    finishInner();
    ready = true;
    await expect(result).resolves.toBe("done");
  });

  it("reports pending state and pending promises only for registered objects", () => {
    const value = {};
    expect(isPending(value)).toBe(false);
    expect(getPendingPromise(value)).toBeUndefined();

    const pendingSource = createSource();
    const promise = Promise.resolve();
    registerPendingState(value, {
      pendingSource,
      isPending: () => true,
      getPromise: () => promise
    });

    expect(isPending(value)).toBe(true);
    expect(getPendingPromise(value)).toBe(promise);
  });
});
