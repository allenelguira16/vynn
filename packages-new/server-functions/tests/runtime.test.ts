import { describe, expect, it } from "vitest";
import {
  createServerReference,
  createServerFunctionHandler,
  getServerFunctionImplementation
} from "../src/server/index.js";
import { serializeServerFunctionValue, deserializeServerFunctionValue } from "../src/serialization.js";

describe("VRE2 server-function runtime", () => {
  it("round-trips rich values with the tagged serializer", () => {
    const source = {
      date: new Date("2026-12-22T00:00:00.000Z"),
      map: new Map([["answer", 42]]),
      set: new Set(["vynn"]),
      bigint: 123n
    };
    const result = deserializeServerFunctionValue(serializeServerFunctionValue(source)) as typeof source;

    expect(result.date).toEqual(source.date);
    expect(result.map).toEqual(source.map);
    expect(result.set).toEqual(source.set);
    expect(result.bigint).toBe(source.bigint);
  });

  it("handles an RPC request through the isolated server runtime", async () => {
    const id = "vynn_0123456789abcdefabcd";
    createServerReference((value: string) => "saved:" + value, id);

    const handler = createServerFunctionHandler({
      endpoint: "/__vynn/server-function",
      resolve: async functionId =>
        functionId === id ? getServerFunctionImplementation(id) : undefined
    });
    const response = await handler(new Request("https://example.test/__vynn/server-function", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        version: 1,
        id,
        args: serializeServerFunctionValue(["hello"]),
        captures: serializeServerFunctionValue([])
      })
    }));

    expect(response?.status).toBe(200);
    const payload = await response!.json() as { ok: boolean; value: unknown };
    expect(payload.ok).toBe(true);
    expect(deserializeServerFunctionValue(payload.value)).toBe("saved:hello");
  });
});
