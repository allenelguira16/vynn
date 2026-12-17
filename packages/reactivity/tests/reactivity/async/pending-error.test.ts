import { afterEach, describe, expect, it, vi } from "vitest";

import { configureReactivityRuntime } from "../../../src/runtime-integration";
import { PendingReadError } from "../../../src/reactivity/async/pending-error";
import { node } from "../../../src/reactivity/graph";

afterEach(() => {
  configureReactivityRuntime({ getAsyncBoundary: undefined });
});

describe("reactivity/async/pending-error.ts", () => {
  it("works without a host async boundary", () => {
    const error = new PendingReadError(Promise.resolve(), node());

    expect(error.boundary).toBeUndefined();
    expect(error.name).toBe("PendingReadError");
  });

  it("uses the optional host async boundary", () => {
    const boundary = vi.fn();
    const promise = Promise.resolve("ready");

    configureReactivityRuntime({ getAsyncBoundary: () => boundary });

    const error = new PendingReadError(promise, node());

    expect(error.boundary).toBe(boundary);
    expect(boundary).toHaveBeenCalledExactlyOnceWith(promise);
  });

  it("can suppress registering the promise with the host boundary", () => {
    const boundary = vi.fn();

    configureReactivityRuntime({ getAsyncBoundary: () => boundary });

    const error = new PendingReadError(Promise.resolve(), node(), false);

    expect(error.boundary).toBe(boundary);
    expect(boundary).not.toHaveBeenCalled();
  });
});
