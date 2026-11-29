import { describe, expect, it, vi } from "vitest";

import { getOwner } from "../../src/life-cycle/owner";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { renderToServer } from "../../src/server/render-to-server";
import {
  createSSRAsync,
  createSSRDeferred,
  createSSRText,
} from "../../src/render/resolve-node";
import type { JSX } from "../../src/types/jsx";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
}

describe("server rendering lifecycle", () => {
  it("keeps concurrent async renders attached to their own owner", async () => {
    const firstPending = createDeferred();
    const secondPending = createDeferred();

    let firstOwner: ReturnType<typeof getOwner> = null;
    let secondOwner: ReturnType<typeof getOwner> = null;
    let firstResolvedOwner: ReturnType<typeof getOwner> = null;
    let secondResolvedOwner: ReturnType<typeof getOwner> = null;

    const firstRender = renderToServer(() => {
      firstOwner = getOwner();

      return createSSRAsync(
        () => [createSSRText("Loading first")],
        () => {
          firstResolvedOwner = getOwner();
          return [createSSRText("First ready")];
        },
        [firstPending.promise],
      ) as unknown as JSX.Element;
    }, "async");

    const secondRender = renderToServer(() => {
      secondOwner = getOwner();

      return createSSRAsync(
        () => [createSSRText("Loading second")],
        () => {
          secondResolvedOwner = getOwner();
          return [createSSRText("Second ready")];
        },
        [secondPending.promise],
      ) as unknown as JSX.Element;
    }, "async");

    expect(firstOwner).not.toBeNull();
    expect(secondOwner).not.toBeNull();
    expect(secondOwner).not.toBe(firstOwner);

    // Resolve the second render first to make the two async continuations overlap.
    secondPending.resolve();
    await Promise.resolve();
    firstPending.resolve();

    const [firstResult, secondResult] = await Promise.all([
      firstRender,
      secondRender,
    ]);

    expect(firstResolvedOwner).toBe(firstOwner);
    expect(secondResolvedOwner).toBe(secondOwner);
    expect(firstResult.body).toContain("First ready");
    expect(secondResult.body).toContain("Second ready");
  });

  it("disposes the render owner when a streaming response is cancelled", async () => {
    const pending = createDeferred();
    const cleanup = vi.fn();
    let appWasRendered = false;

    const result = renderToServer(() => {
      appWasRendered = true;
      onDestroy(cleanup);

      return createSSRAsync(
        () => [createSSRText("Loading")],
        () => [createSSRText("Ready")],
        [pending.promise],
      ) as unknown as JSX.Element;
    }, "stream");

    const reader = result.body.getReader();
    expect(appWasRendered).toBe(true);

    await reader.cancel();

    expect(cleanup).toHaveBeenCalledOnce();

    // Let the abandoned boundary settle. It must not dispose the owner twice.
    pending.resolve();
    await pending.promise;
    await Promise.resolve();

    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("does not dispose the render owner twice when one stream boundary fails", async () => {
    const failing = createDeferred();
    const stillPending = createDeferred();
    const cleanup = vi.fn();
    const failure = new Error("first boundary failed");

    const result = renderToServer(() => {
      onDestroy(cleanup);

      return [
        createSSRAsync(
          () => [createSSRText("First loading")],
          () => {
            throw failure;
          },
          [failing.promise],
        ),
        createSSRAsync(
          () => [createSSRText("Second loading")],
          () => [createSSRText("Second ready")],
          [stillPending.promise],
        ),
      ] as unknown as JSX.Element;
    }, "stream");

    const reader = result.body.getReader();
    const initial = await reader.read();

    expect(initial.done).toBe(false);
    expect(new TextDecoder().decode(initial.value)).toContain("First loading");

    failing.reject(failure);

    await expect(reader.read()).rejects.toBe(failure);
    expect(cleanup).toHaveBeenCalledOnce();

    // The other boundary may settle after the stream and its owner are gone.
    stillPending.resolve();
    await stillPending.promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("does not resume initial deferred work after the stream is cancelled", async () => {
    const pending = createDeferred();
    const cleanup = vi.fn();
    const renderChildren = vi.fn(() => [createSSRText("Should not render")]);

    const result = renderToServer(() => {
      onDestroy(cleanup);

      return createSSRDeferred(renderChildren, [pending.promise]) as unknown as JSX.Element;
    }, "stream");

    const reader = result.body.getReader();
    await reader.cancel();

    expect(cleanup).toHaveBeenCalledOnce();

    pending.resolve();
    await pending.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(renderChildren).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("does not resume concurrent boundary work after cancellation", async () => {
    const firstBoundary = createDeferred();
    const secondBoundary = createDeferred();
    const firstDeferred = createDeferred();
    const secondDeferred = createDeferred();
    const firstChildrenStarted = createDeferred();
    const secondChildrenStarted = createDeferred();
    const cleanup = vi.fn();
    const firstDeferredChildren = vi.fn(() => [createSSRText("First deferred child")]);
    const secondDeferredChildren = vi.fn(() => [createSSRText("Second deferred child")]);

    const result = renderToServer(() => {
      onDestroy(cleanup);

      return [
        createSSRAsync(
          () => [createSSRText("First loading")],
          () => {
            firstChildrenStarted.resolve();
            return [
              createSSRDeferred(firstDeferredChildren, [firstDeferred.promise]),
              createSSRText("First trailing content"),
            ];
          },
          [firstBoundary.promise],
        ),
        createSSRAsync(
          () => [createSSRText("Second loading")],
          () => {
            secondChildrenStarted.resolve();
            return [
              createSSRDeferred(secondDeferredChildren, [secondDeferred.promise]),
              createSSRText("Second trailing content"),
            ];
          },
          [secondBoundary.promise],
        ),
      ] as unknown as JSX.Element;
    }, "stream");

    const reader = result.body.getReader();
    const initial = await reader.read();

    expect(initial.done).toBe(false);
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("First loading");
    expect(initialHTML).toContain("Second loading");

    firstBoundary.resolve();
    secondBoundary.resolve();
    await Promise.all([firstChildrenStarted.promise, secondChildrenStarted.promise]);

    await reader.cancel();

    expect(cleanup).toHaveBeenCalledOnce();

    firstDeferred.resolve();
    secondDeferred.resolve();
    await Promise.all([firstDeferred.promise, secondDeferred.promise]);
    await Promise.resolve();
    await Promise.resolve();

    expect(firstDeferredChildren).not.toHaveBeenCalled();
    expect(secondDeferredChildren).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
  });

});
