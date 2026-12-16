import { describe, expect, it } from "vitest";
import { registerServerFunctionCodec } from "../src";
import {
  deserializeServerFunctionValue,
  serializeServerFunctionValue,
} from "../src/internal";

describe("@vynn/reactivity server-function serialization", () => {
  it("round-trips tagged values and preserves special numeric values", () => {
    const value = {
      timestamp: new Date("2026-12-01T12:00:00.000Z"),
      selected: new Set(["one", "two"]),
      lookup: new Map<unknown, unknown>([["answer", 42], [12n, { ready: true }]]),
      missing: undefined,
      negativeZero: -0,
      notANumber: Number.NaN,
      bigNumber: 12n,
    };

    const restored = deserializeServerFunctionValue(
      JSON.parse(JSON.stringify(serializeServerFunctionValue(value))),
    ) as typeof value;
    expect(restored.timestamp).toEqual(value.timestamp);
    expect(restored.selected).toEqual(value.selected);
    expect(restored.lookup).toEqual(value.lookup);
    expect(restored.missing).toBeUndefined();
    expect(Object.is(restored.negativeZero, -0)).toBe(true);
    expect(Number.isNaN(restored.notANumber)).toBe(true);
    expect(restored.bigNumber).toBe(12n);
  });

  it("uses the shared codec registry for application-defined classes", () => {
    class TeamId {
      constructor(readonly value: string) {}
    }

    const unregister = registerServerFunctionCodec<TeamId>({
      tag: "server-team-id",
      test: (value): value is TeamId => value instanceof TeamId,
      serialize: value => value.value,
      deserialize: value => new TeamId(String(value)),
    });

    try {
      const encoded = serializeServerFunctionValue([new TeamId("team-42")]);
      const restored = deserializeServerFunctionValue(
        JSON.parse(JSON.stringify(encoded)),
      ) as TeamId[];

      expect(restored[0]).toBeInstanceOf(TeamId);
      expect(restored[0]?.value).toBe("team-42");
    } finally {
      unregister();
    }
  });

  it("rejects cyclic values and executable values", () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(() => serializeServerFunctionValue(cyclic)).toThrow(/Cyclic/);
    expect(() => serializeServerFunctionValue(() => "not serializable")).toThrow(/Functions and symbols/);
  });
});
