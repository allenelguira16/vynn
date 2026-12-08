import { describe, expect, it } from "vitest";

import { vynnOxcPlugin } from "../../src/plugins/jsx-transpiler.ts";

describe("Vynn Vite JSX adapter", () => {
  it("returns transformed code and a source map", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    const result = transform.call(
      {} as never,
      "function Page() { return <main>Content</main>; }",
      "/project/src/page.tsx",
    );

    expect(result).toMatchObject({
      code: expect.any(String),
      map: expect.any(Object),
    });
  });

  it("transforms modules containing synchronous state calls without JSX", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    const result = transform.call(
      {} as never,
      'import { $state } from "vynn"; export const count = $state(0);',
      "/project/src/state.ts",
    );

    expect(result).toMatchObject({
      code: expect.stringContaining('from "vynn/internal/state"'),
      map: expect.any(Object),
    });
    expect(result?.code).not.toMatch(/\\$state\\s*\\(0\\)/);
  });

  it("ignores dependencies and modules without JSX", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    expect(
      transform.call({} as never, "<main />", "/project/node_modules/lib/index.tsx"),
    ).toBeNull();
    expect(transform.call({} as never, "const value = 1;", "/project/src/value.ts")).toBeNull();
    expect(transform.call({} as never, "<main />", "/project/src/page.json")).toBeNull();
    expect(transform.call({} as never, "<main />", "\0virtual:page.tsx")).toBeNull();
  });
});


describe("Vynn JSX adapter options", () => {
  it("can be disabled without invoking the compiler", () => {
    const plugin = vynnOxcPlugin({ enabled: false });
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    expect(
      transform.call({} as never, "function Page() { return <main />; }", "/project/Page.tsx"),
    ).toBeNull();
  });

  it("transforms JavaScript JSX files and strips query parameters from the filename", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    const result = transform.call(
      {} as never,
      "function Page() { return <main>Content</main>; }",
      "/project/src/page.jsx?import",
    );

    expect(result?.code).toContain("main");
    expect(result?.map).toBeTruthy();
  });
});
