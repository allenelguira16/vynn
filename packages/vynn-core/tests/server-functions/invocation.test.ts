import { describe, expect, it } from "vitest";

import {
  invokeServerFunction,
  SERVER_FUNCTION_INVOKE,
  type ServerFunctionInvocationOptions,
} from "../../src/server-functions/invocation";

describe("server-functions/invocation.ts", () => {
  it("calls a generated server-function invoker with its arguments and signal", async () => {
    let receivedArgs: unknown[] | undefined;
    let receivedOptions: ServerFunctionInvocationOptions | undefined;
    const reference = Object.assign(
      (_value: number) => Promise.resolve(-1),
      {
        [SERVER_FUNCTION_INVOKE]: (
          args: unknown[],
          options?: ServerFunctionInvocationOptions,
        ) => {
          receivedArgs = args;
          receivedOptions = options;
          return Promise.resolve(args[0]);
        },
      },
    );
    const signal = new AbortController().signal;

    await expect(invokeServerFunction(reference, [42], { signal })).resolves.toBe(42);
    expect(receivedArgs).toEqual([42]);
    expect(receivedOptions?.signal).toBe(signal);
  });

  it("calls an ordinary function when no transport signal is provided", async () => {
    const reference = (value: number) => Promise.resolve(value + 1);

    await expect(invokeServerFunction(reference, [2])).resolves.toBe(3);
  });

  it("rejects transport options for ordinary function references", () => {
    const reference = (value: number) => Promise.resolve(value);

    expect(() =>
      invokeServerFunction(reference, [1], {
        signal: new AbortController().signal,
      }),
    ).toThrow("AbortSignal options require a generated Vynn server-function reference.");
  });
});
