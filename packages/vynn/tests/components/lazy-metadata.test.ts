import { describe, expect, it } from "vitest";

import {
  isAsyncGetterFromLazy,
  isPromiseFromLazy,
  registerPromiseFromLazy,
  regsterAsyncGetterFromLazy,
} from "../../src/components/lazy-metadata";

describe("components/lazy-metadata.ts", () => {
  it("tracks promises created by a lazy component", () => {
    const lazyPromise = Promise.resolve("loaded");
    const ordinaryPromise = Promise.resolve("ordinary");

    expect(isPromiseFromLazy(lazyPromise)).toBe(false);

    registerPromiseFromLazy(lazyPromise);

    expect(isPromiseFromLazy(lazyPromise)).toBe(true);
    expect(isPromiseFromLazy(ordinaryPromise)).toBe(false);
  });

  it("tracks async getters by object identity", () => {
    const lazyGetter = () => "value";
    const ordinaryGetter = () => "value";

    expect(isAsyncGetterFromLazy(lazyGetter)).toBe(false);

    regsterAsyncGetterFromLazy(lazyGetter);

    expect(isAsyncGetterFromLazy(lazyGetter)).toBe(true);
    expect(isAsyncGetterFromLazy(ordinaryGetter)).toBe(false);
  });
});
