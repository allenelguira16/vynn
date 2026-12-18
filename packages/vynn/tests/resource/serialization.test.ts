import { describe, expect, it } from "vitest";

import {
  deserializeAsyncHydrationValue,
  serializeAsyncHydrationValue,
} from "@vynn/server-function/serialization";
import { registerServerFunctionCodec } from "@vynn/server-function/serialization";

describe("resource/serialization.ts", () => {
  it("keeps ordinary JSON values in their native shape", () => {
    const value = {
      name: "Vynn",
      active: true,
      count: 3,
      tags: ["reactive", "jsx"],
      nested: { ready: null },
    };

    const encoded = serializeAsyncHydrationValue(value);

    expect(encoded).toEqual(value);
    expect(deserializeAsyncHydrationValue(JSON.parse(JSON.stringify(encoded)))).toEqual(value);
  });

  it("uses the tagged serializer for special JavaScript values", () => {
    const value = {
      createdAt: new Date("2026-11-29T00:00:00.000Z"),
      selected: new Set(["one", "two"]),
      lookup: new Map([["answer", 42]]),
    };

    const encoded = serializeAsyncHydrationValue(value);
    const restored = deserializeAsyncHydrationValue(JSON.parse(JSON.stringify(encoded))) as typeof value;

    expect(restored.createdAt).toEqual(value.createdAt);
    expect(restored.selected).toEqual(value.selected);
    expect(restored.lookup).toEqual(value.lookup);
  });

  it("shares custom codecs with the server-function serialization package", () => {
    class Money {
      constructor(readonly cents: number) {}
    }

    const unregister = registerServerFunctionCodec<Money>({
      tag: "resource-money",
      test: (value): value is Money => value instanceof Money,
      serialize: (value) => value.cents,
      deserialize: (value) => new Money(Number(value)),
    });

    try {
      const encoded = serializeAsyncHydrationValue(new Money(125));
      const restored = deserializeAsyncHydrationValue(
        JSON.parse(JSON.stringify(encoded)),
      );

      expect(restored).toBeInstanceOf(Money);
      expect(restored).toEqual(new Money(125));
    } finally {
      unregister();
    }
  });

  it("escapes user arrays that resemble the hydration protocol envelope", () => {
    const value = ["$vynn:async", "json", { userData: true }];
    const encoded = serializeAsyncHydrationValue(value);

    expect(encoded).toEqual(["$vynn:async", "json", value]);
    expect(deserializeAsyncHydrationValue(JSON.parse(JSON.stringify(encoded)))).toEqual(value);
  });

  it("falls back for undefined, negative zero, sparse arrays, and non-finite numbers", () => {
    const sparse = new Array(2);
    sparse[1] = undefined;
    const value = [undefined, -0, NaN, Infinity, sparse];

    const encoded = serializeAsyncHydrationValue(value);
    const restored = deserializeAsyncHydrationValue(JSON.parse(JSON.stringify(encoded))) as unknown[];

    expect(0 in restored).toBe(true);
    expect(restored[0]).toBeUndefined();
    expect(Object.is(restored[1], -0)).toBe(true);
    expect(Number.isNaN(restored[2])).toBe(true);
    expect(restored[3]).toBe(Infinity);
    expect(0 in (restored[4] as unknown[])).toBe(false);
    expect(1 in (restored[4] as unknown[])).toBe(true);
  });

  it("handles an envelope-like array nested inside an ordinary object", () => {
    const value = {
      payload: ["$vynn:async", "tagged", ["user", "data"]],
    };

    const restored = deserializeAsyncHydrationValue(
      JSON.parse(JSON.stringify(serializeAsyncHydrationValue(value))),
    );

    expect(restored).toEqual(value);
  });
});
