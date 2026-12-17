import { describe, expect, it } from "vitest";

import { createSSRErrorBoundary, createSSRDeferred, createSSRText } from "@vynn/render/internal/render/resolve-node";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "@vynn/render/internal/types/jsx";

describe("server async rendering edge cases", () => {
  it("continues after a rejected non-blocking deferred dependency", async () => {
    const failure = new Error("background work failed");
    const result = await renderToServer(
      () => createSSRDeferred(
        () => [createSSRText("deferred content")],
        [Promise.reject(failure)],
        false,
      ) as unknown as JSX.Element,
      "string",
    );

    expect(result.body).toBe("deferred content");
  });

  it("rejects when blocking deferred work fails", async () => {
    const failure = new Error("blocking work failed");
    const result = renderToServer(
      () => createSSRDeferred(
        () => [createSSRText("must not render")],
        [Promise.reject(failure)],
        true,
      ) as unknown as JSX.Element,
      "string",
    );

    await expect(result).rejects.toBe(failure);
  });

  it("uses a stored error boundary fallback without evaluating its children", async () => {
    const failure = new Error("already failed");
    let childrenCalled = false;
    const result = await renderToServer(
      () => createSSRErrorBoundary(
        11,
        () => [createSSRText("stored fallback")],
        () => {
          childrenCalled = true;
          return [createSSRText("should not render")];
        },
        failure,
      ) as unknown as JSX.Element,
      "string",
    );

    expect(result.body).toContain("stored fallback");
    expect(result.body).not.toContain("should not render");
    expect(childrenCalled).toBe(false);
  });

  it("catches an async child failure when the nearest boundary claims it", async () => {
    const failure = new Error("owned child failed");
    const boundary: ReturnType<typeof createSSRErrorBoundary> = createSSRErrorBoundary(
      12,
      () => [createSSRText("nearest fallback")],
      () => {
        throw failure;
      },
      undefined,
      () => boundary,
    );

    const result = await renderToServer(
      () => boundary as unknown as JSX.Element,
      "string",
    );

    expect(result.body).toContain("nearest fallback");
  });

  it("bubbles async errors that are not claimed by the boundary", async () => {
    const failure = new Error("unclaimed child failure");
    const boundary = createSSRErrorBoundary(
      13,
      () => [createSSRText("wrong fallback")],
      () => {
        throw failure;
      },
      undefined,
      () => undefined,
    );

    await expect(
      renderToServer(() => boundary as unknown as JSX.Element, "string"),
    ).rejects.toBe(failure);
  });

  it("bubbles non-Error values through an async error boundary", async () => {
    const boundary = createSSRErrorBoundary(
      14,
      () => [createSSRText("wrong fallback")],
      () => {
        throw "not an Error";
      },
      undefined,
      () => {
        throw new Error("the boundary must not run");
      },
    );

    await expect(
      renderToServer(() => boundary as unknown as JSX.Element, "string"),
    ).rejects.toBe("not an Error");
  });
});
