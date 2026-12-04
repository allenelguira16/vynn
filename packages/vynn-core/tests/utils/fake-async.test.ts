import { afterEach, describe, expect, it } from "vitest";

import { withFakeAsyncApis } from "../../src/utils/fake-async";

const nativePromise = globalThis.Promise;
const nativeFetch = globalThis.fetch;

afterEach(() => {
  expect(globalThis.Promise).toBe(nativePromise);
  expect(globalThis.fetch).toBe(nativeFetch);
});

describe("utils/fake-async.ts", () => {
  it("replaces async APIs only while the callback is running", () => {
    let fakePromise: PromiseConstructor | undefined;
    let fakeFetch: typeof fetch | undefined;

    const result = withFakeAsyncApis(() => {
      fakePromise = globalThis.Promise;
      fakeFetch = globalThis.fetch;

      expect(globalThis.Promise).not.toBe(nativePromise);
      expect(Promise.resolve("ignored")).toHaveProperty("then");
      expect(globalThis.fetch).not.toBe(nativeFetch);

      return "synchronous result";
    });

    expect(result).toBe("synchronous result");
    expect(fakePromise).not.toBe(nativePromise);
    expect(fakeFetch).not.toBe(nativeFetch);
    expect(globalThis.Promise).toBe(nativePromise);
    expect(globalThis.fetch).toBe(nativeFetch);
  });

  it("restores the original APIs when the callback throws", () => {
    expect(() =>
      withFakeAsyncApis(() => {
        expect(globalThis.Promise).not.toBe(nativePromise);
        throw new Error("probe failed");
      }),
    ).toThrow("probe failed");

    expect(globalThis.Promise).toBe(nativePromise);
    expect(globalThis.fetch).toBe(nativeFetch);
  });

  it("does not replace fetch when the global is unavailable", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");

    try {
      Reflect.deleteProperty(globalThis, "fetch");

      withFakeAsyncApis(() => {
        expect(globalThis.Promise).not.toBe(nativePromise);
        expect("fetch" in globalThis).toBe(false);
      });

      expect("fetch" in globalThis).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "fetch", descriptor);
    }
  });

  it("replaces Promise static methods with inert promises", () => {
    withFakeAsyncApis(() => {
      const pending = Promise.resolve(1);

      expect(Promise.resolve()).toBe(pending);
      expect(Promise.reject("nope")).toBe(pending);
      expect(Promise.all([])).toBe(pending);
      expect(Promise.allSettled([])).toBe(pending);
      expect(Promise.race([])).toBe(pending);
      expect(Promise.any([])).toBe(pending);
      expect(pending.catch()).toBe(pending);
      expect(pending.finally()).toBe(pending);
      expect(Object.prototype.toString.call(pending)).toBe("[object Promise]");

      const deferred = Promise.withResolvers();
      expect(deferred.promise).toBe(pending);
      deferred.resolve("ignored");
      deferred.reject("ignored");
    });
  });

  it("uses a fake fetch that never settles and restores its descriptor", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
    let fakeResult: Promise<Response> | undefined;
    let fakeFetch: typeof fetch | undefined;

    try {
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        enumerable: true,
        writable: false,
        value: nativeFetch,
      });

      const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");

      withFakeAsyncApis(() => {
        fakeFetch = globalThis.fetch;
        fakeResult = globalThis.fetch("/ignored");
        expect(fakeFetch).not.toBe(nativeFetch);
        expect(fakeResult).toHaveProperty("then");
      });

      expect(fakeFetch).not.toBe(nativeFetch);
      expect(fakeResult).toHaveProperty("then");
      expect(Object.getOwnPropertyDescriptor(globalThis, "fetch")).toEqual(originalDescriptor);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "fetch", descriptor);
      else Reflect.deleteProperty(globalThis, "fetch");
    }
  });

  it("observes a thenable result without replacing the callback return value", async () => {
    let thenCalled = false;
    const thenable = {
      then(resolve: (value: string) => void) {
        thenCalled = true;
        resolve("done");
      },
    };

    const result = withFakeAsyncApis(() => thenable);

    expect(result).toBe(thenable);
    await nativePromise.resolve();
    await nativePromise.resolve();
    expect(thenCalled).toBe(true);
  });

  it("restores the global APIs when inspecting a returned thenable throws", () => {
    const failure = new Error("invalid then getter");
    const thenable = Object.defineProperty({}, "then", {
      get() {
        throw failure;
      },
    });

    expect(() => withFakeAsyncApis(() => thenable)).toThrow(failure);
    expect(globalThis.Promise).toBe(nativePromise);
    expect(globalThis.fetch).toBe(nativeFetch);
  });

  it("invokes Promise executors during the async probe and swallows their errors", () => {
    let executorCalls = 0;
    const failure = new Error("probe-only rejection");

    const pending = withFakeAsyncApis(() => new Promise<void>((resolve) => {
      executorCalls++;
      resolve();
      throw failure;
    }));

    expect(executorCalls).toBe(1);
    expect(pending).toHaveProperty("then");
    expect(globalThis.Promise).toBe(nativePromise);
  });


});
