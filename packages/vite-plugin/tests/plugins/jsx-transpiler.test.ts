import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import { build } from "vite";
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
    expect(result?.code).not.toContain("$state(0)");
  });

  it("tree-shakes the async state runtime from a direct-value counter bundle", async () => {
    const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
    const entry = fileURLToPath(new URL("../fixtures/sync-state-counter.tsx", import.meta.url));
    const result = await build({
      configFile: false,
      root: packageRoot,
      plugins: [vynnOxcPlugin()],
      build: {
        lib: {
          entry,
          formats: ["es"],
          fileName: "counter",
        },
        minify: true,
        sourcemap: false,
        write: false,
      },
    });

    const outputs = Array.isArray(result)
      ? result.flatMap(buildResult => buildResult.output)
      : result.output;
    const modules: string[] = [];
    const chunks: string[] = [];

    for (const output of outputs) {
      if (output.type !== "chunk") continue;
      modules.push(...Object.keys(output.modules));
      chunks.push(output.code);
    }

    const normalizedModules = modules.map(module => module.replaceAll("\\", "/"));
    const bundleCode = chunks.join("\\n");
    const gzipBytes = chunks.reduce(
      (total, code) => total + gzipSync(Buffer.from(code)).byteLength,
      0,
    );

    expect(normalizedModules.some(module => module.endsWith("/dist/client/internal/state.js"))).toBe(true);
    expect(normalizedModules.some(module => module.endsWith("/dist/client/index.js"))).toBe(false);
    expect(bundleCode).not.toContain("Cannot execute a disposed async state initializer.");
    expect(gzipBytes).toBeGreaterThan(0);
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
