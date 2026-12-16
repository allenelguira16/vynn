import { describe, expect, it } from "vitest";
import {
  deserializeResourceSnapshotValue,
  registerResourceCodec,
  serializeResourceSnapshotValue,
} from "../src/resource-serialization";

function roundTrip<T>(value: T): T {
  const encoded = serializeResourceSnapshotValue(value);
  if (!encoded.ok) throw new Error("Expected the resource snapshot value to be serializable.");
  return deserializeResourceSnapshotValue(JSON.parse(JSON.stringify(encoded.value))) as T;
}

describe("@vynn/reactivity resource snapshot serialization", () => {
  it("keeps ordinary JSON-compatible values in their native shape", () => {
    const value = {
      name: "Vynn",
      active: true,
      count: 3,
      tags: ["reactive", "jsx"],
      nested: { ready: null },
    };
    const encoded = serializeResourceSnapshotValue(value);
    expect(encoded).toEqual({ ok: true, value });
    expect(roundTrip(value)).toEqual(value);
  });

  it("round-trips Date, Map, Set, RegExp, BigInt, URL, and URLSearchParams", () => {
    const value = {
      createdAt: new Date("2026-11-29T00:00:00.000Z"),
      selected: new Set(["one", "two"]),
      lookup: new Map<unknown, unknown>([["answer", 42], [12n, { ready: true }]]),
      matcher: Object.assign(/vynn/gi, { lastIndex: 3 }),
      revision: 12n,
      url: new URL("https://example.com/a?b=1"),
      query: new URLSearchParams("a=1&a=2"),
    };
    const restored = roundTrip(value);
    expect(restored.createdAt).toEqual(value.createdAt);
    expect(restored.selected).toEqual(value.selected);
    expect(restored.lookup).toEqual(value.lookup);
    expect(restored.matcher.source).toBe(value.matcher.source);
    expect(restored.matcher.flags).toBe(value.matcher.flags);
    expect(restored.matcher.lastIndex).toBe(3);
    expect(restored.revision).toBe(12n);
    expect(restored.url).toEqual(value.url);
    expect(restored.query.toString()).toBe("a=1&a=2");
  });

  it("preserves undefined, non-finite numbers, negative zero, and sparse arrays", () => {
    const sparse = new Array(2);
    sparse[1] = undefined;
    const restored = roundTrip([undefined, -0, NaN, Infinity, -Infinity, sparse]);
    expect(restored[0]).toBeUndefined();
    expect(Object.is(restored[1], -0)).toBe(true);
    expect(Number.isNaN(restored[2])).toBe(true);
    expect(restored[3]).toBe(Infinity);
    expect(restored[4]).toBe(-Infinity);
    expect(0 in (restored[5] as unknown[])).toBe(false);
    expect(1 in (restored[5] as unknown[])).toBe(true);
    expect((restored[5] as unknown[])[1]).toBeUndefined();
  });

  it("round-trips Error causes, ArrayBuffers, DataViews, and typed arrays", () => {
    const error = new Error("failed");
    Object.defineProperty(error, "cause", { value: { code: 503 }, configurable: true });
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const data = new DataView(new Uint8Array([8, 9, 10]).buffer);
    const typed = new Uint16Array([7, 11, 19]);
    const restored = roundTrip({ error, buffer, data, typed });
    expect(restored.error.message).toBe("failed");
    expect((restored.error as Error & { cause: unknown }).cause).toEqual({ code: 503 });
    expect(Array.from(new Uint8Array(restored.buffer))).toEqual([1, 2, 3, 4]);
    expect(Array.from(new Uint8Array(restored.data.buffer))).toEqual([8, 9, 10]);
    expect(Array.from(restored.typed)).toEqual([7, 11, 19]);
  });

  it("escapes top-level arrays that resemble the resource protocol envelope", () => {
    const value = ["$vynn:async", "json", { userData: true }];
    const encoded = serializeResourceSnapshotValue(value);
    expect(encoded).toEqual({ ok: true, value: ["$vynn:async", "json", value] });
    expect(roundTrip(value)).toEqual(value);
    expect(roundTrip({ nested: value })).toEqual({ nested: value });
  });

  it("preserves repeated references and cycles across plain objects, arrays, Maps, and Sets", () => {
    const shared = { label: "shared" };
    const root: Record<string, unknown> = {
      first: shared,
      second: shared,
      items: [shared],
      lookup: new Map<unknown, unknown>(),
      unique: new Set<unknown>(),
    };
    root.self = root;
    (root.lookup as Map<unknown, unknown>).set(shared, root);
    (root.unique as Set<unknown>).add(root);
    const restored = roundTrip(root);

    expect(restored.self).toBe(restored);
    expect(restored.first).toBe(restored.second);
    expect((restored.items as unknown[])[0]).toBe(restored.first);
    expect((restored.lookup as Map<unknown, unknown>).get(restored.first)).toBe(restored);
    expect((restored.unique as Set<unknown>).has(restored)).toBe(true);
  });

  it("preserves aliases in otherwise JSON-compatible object graphs", () => {
    const shared = { count: 1 };
    const restored = roundTrip({ a: shared, b: shared });
    expect(restored.a).toBe(restored.b);
  });

  it("preserves cycles through Error causes", () => {
    const error = new Error("self");
    Object.defineProperty(error, "cause", { value: error, configurable: true });
    const restored = roundTrip(error);
    expect((restored as Error & { cause: unknown }).cause).toBe(restored);
  });

  it("supports registered application codecs and reference preservation", () => {
    class Point {
      constructor(readonly x: number, readonly y: number) {}
    }
    const codec = {
      tag: "test-point",
      test: (value: unknown): value is Point => value instanceof Point,
      serialize: (value: Point) => ({ x: value.x, y: value.y }),
      deserialize: (value: unknown) => {
        const point = value as { x: number; y: number };
        return new Point(point.x, point.y);
      },
    };
    const unregister = registerResourceCodec(codec);
    try {
      expect(() => registerResourceCodec(codec)).toThrow("already registered");
      const point = new Point(5, 8);
      const restored = roundTrip({ a: point, b: point });
      expect(restored.a).toBeInstanceOf(Point);
      expect(restored.a).toBe(restored.b);
      expect(restored.a).toEqual(point);
    } finally {
      unregister();
    }

    const encoded = ["$vynn:async", "tagged", ["custom", 0, "test-point", ["object", 1, false, []]]];
    expect(() => deserializeResourceSnapshotValue(encoded)).toThrow("No resource value codec");
  });

  it("supports custom values that refer back to a containing plain object", () => {
    class ParentReference {
      constructor(readonly parent: Record<string, unknown>) {}
    }
    const unregister = registerResourceCodec({
      tag: "parent-reference",
      test: (value: unknown): value is ParentReference => value instanceof ParentReference,
      serialize: value => ({ parent: value.parent }),
      deserialize: value => new ParentReference((value as { parent: Record<string, unknown> }).parent),
    });
    try {
      const root: Record<string, unknown> = {};
      root.child = new ParentReference(root);
      const restored = roundTrip(root);
      expect((restored.child as ParentReference).parent).toBe(restored);
    } finally {
      unregister();
    }
  });

  it("rejects custom codecs whose serialized payload points directly back to the custom value", () => {
    class SelfReference {
      payload: unknown = this;
    }
    const unregister = registerResourceCodec({
      tag: "self-reference",
      test: (value: unknown): value is SelfReference => value instanceof SelfReference,
      serialize: value => ({ payload: value.payload }),
      deserialize: value => Object.assign(new SelfReference(), value),
    });
    try {
      expect(serializeResourceSnapshotValue(new SelfReference())).toEqual({ ok: false });
    } finally {
      unregister();
    }
  });

  it("rejects accessor properties without invoking getters", () => {
    let getterRuns = 0;
    const array: unknown[] = [];
    Object.defineProperty(array, "0", {
      configurable: true,
      enumerable: true,
      get() {
        getterRuns++;
        return "must not run";
      },
    });
    array.length = 1;

    const object = Object.defineProperty({}, "value", {
      configurable: true,
      enumerable: true,
      get() {
        getterRuns++;
        return "must not run";
      },
    });

    expect(serializeResourceSnapshotValue(array)).toEqual({ ok: false });
    expect(serializeResourceSnapshotValue(object)).toEqual({ ok: false });
    expect(getterRuns).toBe(0);
  });

  it("omits cyclic, function, symbol, and unsupported class values without a codec", () => {
    class CustomValue { value = 1; }
    expect(serializeResourceSnapshotValue(() => 1)).toEqual({ ok: false });
    expect(serializeResourceSnapshotValue(Symbol("secret"))).toEqual({ ok: false });
    expect(serializeResourceSnapshotValue(new CustomValue())).toEqual({ ok: false });
  });
});
