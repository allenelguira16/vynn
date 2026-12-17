import { describe, expect, it, vi } from "vitest";

import { enterAsyncBoundary } from "../../../src/context/async-boundary";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";
import { node } from "@vynn/reactivity/internal/reactivity/graph";
import { PendingReadError } from "@vynn/reactivity/internal/reactivity/async/pending-error";

describe("reactivity/async/pending-error.ts", () => {
  it("captures the active async boundary and registers its promise", () => {
    const owner = createOwner(null);
    const boundary = vi.fn();
    const promise = Promise.resolve("ready");
    const source = node();

    const error = runWithOwner(owner, () => {
      enterAsyncBoundary(boundary);
      return new PendingReadError(promise, source);
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PendingReadError");
    expect(error.promise).toBe(promise);
    expect(error.source).toBe(source);
    expect(error.boundary).toBe(boundary);
    expect(boundary).toHaveBeenCalledExactlyOnceWith(promise);

    disposeOwner(owner);
  });

  it("can skip registering the promise with the active boundary", () => {
    const owner = createOwner(null);
    const boundary = vi.fn();
    const promise = Promise.resolve("ready");

    const error = runWithOwner(owner, () => {
      enterAsyncBoundary(boundary);
      return new PendingReadError(promise, node(), false);
    });

    expect(error.promise).toBe(promise);
    expect(error.boundary).toBe(boundary);
    expect(boundary).not.toHaveBeenCalled();

    disposeOwner(owner);
  });
});
