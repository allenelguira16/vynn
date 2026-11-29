import { describe, expect, it } from "vitest";

import { Catch } from "../../src/components/catch";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "../../src/types/jsx";

describe("server Catch boundaries", () => {
  it("renders an SSR fallback after a child error", () => {
    const result = renderToServer(() => Catch({
      fallback: error => error.message,
      children: (() => {
        throw new Error("SSR child failed");
      }) as unknown as JSX.Element,
    }), "sync");

    expect(result.body).toContain("SSR child failed");
  });

  it("does not render a fallback when an SSR child succeeds", () => {
    const result = renderToServer(() => Catch({
      fallback: () => "fallback",
      children: "SSR child",
    }), "sync");

    expect(result.body).toContain("SSR child");
    expect(result.body).not.toContain("fallback");
  });

  it("bubbles a fallback error when there is no parent SSR boundary", () => {
    expect(() => renderToServer(() => Catch({
      fallback: () => {
        throw new Error("fallback failed");
      },
      children: (() => {
        throw new Error("child failed");
      }) as unknown as JSX.Element,
    }), "sync")).toThrow("fallback failed");
  });
});
