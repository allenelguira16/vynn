import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createServerReference,
  invokeServerFunction,
  ServerFunctionError,
} from "../../src/server-functions/client";
import { deserializeServerFunctionValue, serializeServerFunctionValue } from "../../src/server-functions/serialization";

const SERVER_FUNCTION_ID = "vynn_0123456789abcdef0123";

function createReference(
  options: Parameters<typeof createServerReference>[1] = {},
): (...args: unknown[]) => Promise<unknown> {
  return createServerReference<(...args: never[]) => unknown>(
    SERVER_FUNCTION_ID,
    options,
  ) as unknown as (...args: unknown[]) => Promise<unknown>;
}

function createSuccessResponse(value: unknown): Response {
  return new Response(
    JSON.stringify({
      version: 1,
      ok: true,
      value: serializeServerFunctionValue(value),
    }),
    { headers: { "content-type": "application/json" } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("server-functions/client.ts", () => {
  it("rejects server-function IDs that do not match the generated format", () => {
    expect(() => createServerReference("not-an-id")).toThrow("Invalid server-function ID");
    expect(() => createServerReference("vynn_0123456789abcdef012")).toThrow(
      "Invalid server-function ID",
    );
  });

  it("sends versioned arguments and decodes the returned value", async () => {
    const fetchMock = vi.fn().mockResolvedValue(createSuccessResponse({ total: 42 }));
    vi.stubGlobal("fetch", fetchMock);

    const reference = createReference({ endpoint: "/rpc" });
    await expect(reference("add", 20, 22)).resolves.toEqual({ total: 42 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    expect(url).toBe("/rpc");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });

    const payload = JSON.parse(String(init.body)) as {
      version: number;
      id: string;
      args: unknown;
      captures: unknown;
    };

    expect(payload.version).toBe(1);
    expect(payload.id).toBe(SERVER_FUNCTION_ID);
    expect(deserializeServerFunctionValue(payload.args)).toEqual(["add", 20, 22]);
    expect(deserializeServerFunctionValue(payload.captures)).toEqual([]);
  });

  it("reads lexical captures immediately before each invocation", async () => {
    let currentCapture = "first";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createSuccessResponse("one"))
      .mockResolvedValueOnce(createSuccessResponse("two"));
    vi.stubGlobal("fetch", fetchMock);

    const reference = createReference(() => [currentCapture]);
    await reference("first call");

    currentCapture = "second";
    await reference("second call");

    const firstPayload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      captures: unknown;
    };
    const secondPayload = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as {
      captures: unknown;
    };

    expect(deserializeServerFunctionValue(firstPayload.captures)).toEqual(["first"]);
    expect(deserializeServerFunctionValue(secondPayload.captures)).toEqual(["second"]);
  });

  it("passes AbortSignal options through invokeServerFunction", async () => {
    const fetchMock = vi.fn().mockResolvedValue(createSuccessResponse("done"));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const reference = createReference();

    await expect(
      invokeServerFunction(reference, ["run"], { signal: controller.signal }),
    ).resolves.toBe("done");

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });

  it("reconstructs structured server errors returned by the server", async () => {
    const details = { resource: "profile", retryAfter: 30 };
    const response = new Response(
      JSON.stringify({
        version: 1,
        ok: false,
        error: {
          name: "PermissionError",
          message: "Access denied",
          code: "ACCESS_DENIED",
          status: 403,
          details: serializeServerFunctionValue(details),
        },
      }),
      { status: 403 },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

    const error = await createReference()().catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(ServerFunctionError);
    expect(error).toMatchObject({
      name: "PermissionError",
      message: "Access denied",
      code: "ACCESS_DENIED",
      status: 403,
      details,
    });
  });

  it("uses a safe generic error when the response is not valid JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("not json", { status: 502 })),
    );

    await expect(createReference()()).rejects.toThrow(
      "Vynn server function request failed (502)",
    );
  });

  it("rejects invalid capture providers and more than 100 captured values", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const invalid = createReference(() => ({ invalid: true }) as unknown as unknown[]);
    await expect(invalid()).rejects.toThrow("captures must be an array");

    const tooMany = createReference(() => Array.from({ length: 101 }, (_, index) => index));
    await expect(tooMany()).rejects.toThrow("at most 100 captured values");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires a generated reference when an AbortSignal is supplied", () => {
    const plainFunction = async (value: string) => value;
    const controller = new AbortController();

    expect(() =>
      invokeServerFunction(plainFunction, ["value"], { signal: controller.signal }),
    ).toThrow("AbortSignal options require a generated Vynn server-function reference");
  });
});
