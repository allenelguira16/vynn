import { describe, expect, it } from "vitest";

import vynn from "../../src/index.ts";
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


describe("Vynn integrated plugin list mode", () => {
  it("passes useFor false through to the JSX compiler", () => {
    const plugin = vynn({ useFor: false }).find(
      (candidate) => candidate.name === "vynn-jsx-transpiler",
    );
    const transform = plugin?.transform;

    if (!plugin || typeof transform !== "function") {
      throw new Error("Expected the integrated Vynn plugin to expose its JSX transform hook.");
    }

    const result = transform.call(
      {} as never,
      `function Page() {
        return <ul>{items.map((item) => <li>{item.name}</li>)}</ul>;
      }`,
      "/project/src/page.tsx",
    );

    if (!result || typeof result === "string") {
      throw new Error("Expected the JSX transform to return generated code.");
    }

    expect(result.code).toContain("items.map");
    expect(result.code).toContain("_$region");
    expect(result.code).not.toContain("_$for");
  });
});
