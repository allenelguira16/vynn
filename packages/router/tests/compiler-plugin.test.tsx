import { describe, expect, it, vi } from "vitest";

vi.mock("@vynn/compiler", () => ({
  transformVynnOxcWithMap: vi.fn(() => ({ code: "compiled", map: null })),
}));

import { transformVynnOxcWithMap } from "@vynn/compiler";
import { createRouterCompilerPlugin } from "../src/compiler-plugin";

describe("router package compiler plugin", () => {
  it("delegates TSX modules to the shared compiler", () => {
    const hook = createRouterCompilerPlugin().transform;
    if (typeof hook !== "function") {
      throw new TypeError("Expected the router compiler transform hook to be a function.");
    }

    const source = `export function Page() { return ${String.fromCharCode(60)}div />; }`;
    const result = hook.call({} as never, source, "/app/page.tsx");

    expect(result).toEqual({ code: "compiled", map: null });
    expect(vi.mocked(transformVynnOxcWithMap)).toHaveBeenCalledWith(
      source,
      "/app/page.tsx",
      {},
    );
  });

  it("skips virtual modules and non-JavaScript files", () => {
    const hook = createRouterCompilerPlugin().transform;
    if (typeof hook !== "function") {
      throw new TypeError("Expected the router compiler transform hook to be a function.");
    }

    expect(hook.call({} as never, "export const value = 1;", "\\0virtual:route")).toBeNull();
    expect(hook.call({} as never, "export const value = 1;", "/app/style.css")).toBeNull();
    expect(vi.mocked(transformVynnOxcWithMap)).not.toHaveBeenCalled();
  });
});
