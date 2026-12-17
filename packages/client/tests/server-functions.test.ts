import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deserializeServerFunctionValue,
  serializeServerFunctionValue,
} from "@vynn/reactivity/internal";
import { createServerReference, invokeServerFunction } from "../src";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("@vynn/client server-function references", () => {
  it("sends typed arguments and captures to the configured RPC endpoint", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(JSON.stringify({
        version: 1,
        ok: true,
        value: serializeServerFunctionValue({ accepted: true, revision: 42n }),
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const action = createServerReference<(message: string) => Promise<unknown>>(
      "vynn_0123456789abcdefabcd",
      {
        endpoint: "/rpc",
        getCaptures: () => [{ tenant: "north" }],
      },
    );
    const controller = new AbortController();
    const result = await invokeServerFunction(action, ["hello"], { signal: controller.signal });

    expect(result).toEqual({ accepted: true, revision: 42n });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, requestInit] = fetchMock.mock.calls[0]!;
    expect(endpoint).toBe("/rpc");
    expect(requestInit?.method).toBe("POST");
    expect(requestInit?.credentials).toBe("include");
    expect(requestInit?.signal).toBe(controller.signal);
    const body = JSON.parse(String(requestInit?.body)) as {
      version: number;
      id: string;
      args: unknown;
      captures: unknown;
    };
    expect(body.version).toBe(1);
    expect(body.id).toBe("vynn_0123456789abcdefabcd");
    expect(deserializeServerFunctionValue(body.args)).toEqual(["hello"]);
    expect(deserializeServerFunctionValue(body.captures)).toEqual([{ tenant: "north" }]);
  });

  it("rejects a reference with an invalid generated identifier", () => {
    expect(() => createServerReference("not-a-vynn-id")).toThrow(/Invalid server-function ID/);
  });
});
