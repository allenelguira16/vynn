import { describe, expect, it } from "vitest";

import { ERROR_BOUNDARY_DATA_SSR_KEY } from "../../src/const";
import { Catch } from "../../src/components/catch";
import { createOwner } from "../../src/life-cycle/owner";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "../../src/types/jsx";

describe("components/Catch SSR", () => {
  it("renders children and serializes the non-fallback boundary state", async () => {
    const result = await renderToServer(
      () => Catch({ children: "Ready" }),
      "string",
    );

    expect(result.body).toContain("Ready");
    expect(result.body).toContain(ERROR_BOUNDARY_DATA_SSR_KEY);
    expect(result.body).toContain('"status":"children"');
  });

  it("renders an Error fallback and serializes its error details", async () => {
    const failure = new TypeError("child failed");
    const result = await renderToServer(
      () => Catch({
        children: (() => {
          throw failure;
        }) as unknown as JSX.Element,
        fallback: error => `Caught ${error.name}: ${error.message}`,
      }),
      "string",
    );

    expect(result.body).toContain("Caught TypeError: child failed");
    expect(result.body).toContain('"status":"fallback"');
    expect(result.body).toContain('"name":"TypeError"');
    expect(result.body).toContain('"message":"child failed"');
  });

  it("renders an empty fallback range when no fallback is supplied", async () => {
    const result = await renderToServer(
      () => Catch({
        children: (() => {
          throw new Error("there is no fallback");
        }) as unknown as JSX.Element,
      }),
      "string",
    );

    expect(result.body.split("<script>")[0]).toBe("<!--eb:0--><!--/eb:0-->");
    expect(result.body).toContain('"status":"fallback"');
    expect(result.body).toContain('"message":"there is no fallback"');
  });

  it("bubbles non-Error child values without invoking the fallback", async () => {
    const failure = { reason: "not an Error" };
    let fallbackCalled = false;
    const result = renderToServer(
      () => Catch({
        children: (() => {
          throw failure;
        }) as unknown as JSX.Element,
        fallback: () => {
          fallbackCalled = true;
          return "must not render";
        },
      }),
      "string",
    );

    await expect(result).rejects.toBe(failure);
    expect(fallbackCalled).toBe(false);
  });

  it("serializes owner-ID reservations created before an SSR child error", async () => {
    const result = await renderToServer(
      () => Catch({
        children: (() => {
          createOwner();
          throw new Error("reserve child identity");
        }) as unknown as JSX.Element,
        fallback: error => error.message,
      }),
      "string",
    );

    expect(result.body).toContain("reserve child identity");
    expect(result.body).toContain('"ownerIDs"');
  });
});
