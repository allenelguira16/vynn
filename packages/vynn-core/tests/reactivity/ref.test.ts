import { describe, expect, it } from "vitest";

import {
  REF,
  WRITABLE_REF,
  isRef,
  isWritableRef,
  markRef,
} from "../../src/reactivity/ref";

describe("reactivity/ref.ts", () => {
  it("marks an object as a readonly reactive ref", () => {
    const value = markRef<{ value: number }, number>({ value: 1 });

    expect(isRef(value)).toBe(true);
    expect(isWritableRef(value)).toBe(false);
    expect(value[REF]).toBe(true);
    expect(WRITABLE_REF in value).toBe(false);
  });

  it("marks a writable ref separately from a readonly ref", () => {
    const value = markRef<{ value: number }, number>({ value: 1 }, true);

    expect(isRef(value)).toBe(true);
    expect(isWritableRef(value)).toBe(true);
    expect(value[REF]).toBe(true);
    expect(WRITABLE_REF in value).toBe(true);
  });

  it("does not expose internal markers during ordinary enumeration", () => {
    const value = markRef({ value: "vynn" }, true);

    expect(Object.keys(value)).toEqual(["value"]);
    expect(Object.getOwnPropertyDescriptor(value, REF)).toMatchObject({
      enumerable: false,
      writable: false,
      configurable: false,
    });
  });

  it("returns false for values that are not marked refs", () => {
    expect(isRef(null)).toBe(false);
    expect(isRef(undefined)).toBe(false);
    expect(isRef(1)).toBe(false);
    expect(isRef("value")).toBe(false);
    expect(isRef({ value: 1 })).toBe(false);
    expect(isWritableRef({ value: 1 })).toBe(false);
  });
});
