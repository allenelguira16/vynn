import { describe, expect, it } from "vitest";

import {
  deserializeServerFunctionValue,
  registerServerFunctionCodec,
  serializeServerFunctionValue,
} from "vynn/internal/server-functions/serialization";

function roundTrip<T>(value: T): T {
  return deserializeServerFunctionValue(
    JSON.parse(JSON.stringify(serializeServerFunctionValue(value))),
  ) as T;
}

describe("server-functions/serialization.ts", () => {
  it("round-trips common primitives and special numbers", () => {
    const value = [
      null,
      undefined,
      "Vynn",
      true,
      false,
      0,
      -0,
      NaN,
      Infinity,
      -Infinity,
      42n,
    ];

    const result = roundTrip(value);

    expect(result.slice(0, 6)).toEqual(value.slice(0, 6));
    expect(Object.is(result[6], -0)).toBe(true);
    expect(Number.isNaN(result[7])).toBe(true);
    expect(result[8]).toBe(Infinity);
    expect(result[9]).toBe(-Infinity);
    expect(result[10]).toBe(42n);
  });

  it("preserves sparse array holes separately from undefined values", () => {
    const sparse = new Array(3);
    sparse[1] = undefined;

    const result = roundTrip(sparse);

    expect(result).toHaveLength(3);
    expect(0 in result).toBe(false);
    expect(1 in result).toBe(true);
    expect(result[1]).toBeUndefined();
    expect(2 in result).toBe(false);
  });

  it("round-trips nested plain objects and null-prototype objects", () => {
    const value = Object.create(null) as Record<string, unknown>;
    value.profile = {
      name: "Vynn",
      preferences: ["simple", "readable"],
    };
    value.active = true;

    const result = roundTrip(value);

    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(result).toEqual(value);
  });

  it("preserves an own __proto__ property without changing the object prototype", () => {
    const value: Record<string, unknown> = {};
    Object.defineProperty(value, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      writable: true,
      configurable: true,
    });

    const result = roundTrip(value);

    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.hasOwn(result, "__proto__")).toBe(true);
    expect(result.__proto__).toEqual({ polluted: true });
  });

  it("round-trips dates, URLs, URLSearchParams, and regular expressions", () => {
    const value = {
      date: new Date("2026-11-29T00:00:00.000Z"),
      invalidDate: new Date(Number.NaN),
      url: new URL("https://example.test/path?query=1"),
      search: new URLSearchParams("tag=vynn&tag=typescript"),
      expression: Object.assign(/vynn+/gi, { lastIndex: 3 }),
    };

    const result = roundTrip(value);

    expect(result.date).toEqual(value.date);
    expect(Number.isNaN(result.invalidDate.getTime())).toBe(true);
    expect(result.url.href).toBe(value.url.href);
    expect([...result.search.entries()]).toEqual([...value.search.entries()]);
    expect(result.expression.source).toBe("vynn+");
    expect(result.expression.flags).toBe("gi");
    expect(result.expression.lastIndex).toBe(3);
  });

  it("round-trips Maps and Sets with nested values", () => {
    const value = {
      map: new Map<unknown, unknown>([
        ["count", 3],
        [{ id: 1 }, new Set(["a", "b"])],
      ]),
      set: new Set([1, "two", false]),
    };

    const result = roundTrip(value);

    expect(result.map.get("count")).toBe(3);
    const [mapKey] = [...result.map.keys()].filter((key) => typeof key === "object");
    expect(mapKey).toEqual({ id: 1 });
    expect(result.map.get(mapKey)).toEqual(new Set(["a", "b"]));
    expect(result.set).toEqual(new Set([1, "two", false]));
  });

  it("round-trips errors and their causes", () => {
    const error = new TypeError("Invalid input", {
      cause: new Error("The value was missing"),
    });

    const result = roundTrip(error);

    expect(result).toBeInstanceOf(Error);
    expect(result.name).toBe("TypeError");
    expect(result.message).toBe("Invalid input");
    expect((result as Error & { cause?: Error }).cause?.message).toBe("The value was missing");
  });

  it("round-trips ArrayBuffers, typed arrays, and DataViews", () => {
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const value = {
      buffer,
      typed: new Uint16Array([10, 20, 30]),
      view: new DataView(buffer, 1, 2),
    };

    const result = roundTrip(value);

    expect([...new Uint8Array(result.buffer)]).toEqual([1, 2, 3, 4]);
    expect(result.typed).toBeInstanceOf(Uint16Array);
    expect([...result.typed]).toEqual([10, 20, 30]);
    expect(result.view).toBeInstanceOf(DataView);
    expect([...new Uint8Array(result.view.buffer)]).toEqual([2, 3]);
  });

  it("rejects functions, symbols, and symbol-keyed properties", () => {
    expect(() => serializeServerFunctionValue(() => undefined)).toThrow(
      "Functions and symbols cannot be sent",
    );
    expect(() => serializeServerFunctionValue(Symbol("secret"))).toThrow(
      "Functions and symbols cannot be sent",
    );

    const value = { visible: true, [Symbol("hidden")]: "value" };
    expect(() => serializeServerFunctionValue(value)).toThrow(
      "Symbol-keyed properties cannot be sent",
    );
  });

  it("rejects cyclic values and deeply nested payloads", () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;

    expect(() => serializeServerFunctionValue(cyclic)).toThrow(
      "Cyclic server-function values are not supported",
    );

    let nested: unknown = "end";
    for (let index = 0; index < 102; index++) nested = { nested };

    expect(() => serializeServerFunctionValue(nested)).toThrow(
      "maximum serialization depth",
    );
  });

  it("rejects custom class instances unless a codec is registered", () => {
    class Point {
      constructor(
        readonly x: number,
        readonly y: number,
      ) {}
    }

    expect(() => serializeServerFunctionValue(new Point(2, 3))).toThrow(
      "Register a codec for custom value types",
    );

    const unregister = registerServerFunctionCodec<Point>({
      tag: "test-point",
      test: (value): value is Point => value instanceof Point,
      serialize: (value) => ({ x: value.x, y: value.y }),
      deserialize: (value) => {
        const point = value as { x: number; y: number };
        return new Point(point.x, point.y);
      },
    });

    try {
      expect(() => registerServerFunctionCodec({
        tag: "test-point",
        test: (_value): _value is Point => false,
        serialize: (value) => value,
        deserialize: (value) => value as Point,
      })).toThrow("already registered");

      const result = roundTrip(new Point(5, 8));
      expect(result).toBeInstanceOf(Point);
      expect(result).toEqual(new Point(5, 8));
    } finally {
      unregister();
    }

    expect(() => deserializeServerFunctionValue(["custom", "test-point", ["null"]])).toThrow(
      "No server-function codec is registered",
    );
  });

  it("rejects unknown or malformed protocol tags", () => {
    expect(() => deserializeServerFunctionValue({ tag: "string" })).toThrow(
      "Invalid serialized server-function protocol value",
    );
    expect(() => deserializeServerFunctionValue(["unknown"])).toThrow(
      "Unknown serialized server-function value tag",
    );
    expect(() => deserializeServerFunctionValue(["string", 123])).toThrow(
      "Invalid serialized string",
    );
  });
});
