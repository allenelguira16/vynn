import { describe, expect, it, vi } from "vitest";

import {
  getSsrPreloadAssets,
  normalizeSsrModuleId,
  vynnSsrPreloadPlugin,
} from "../../src/plugins/ssr-preload.ts";

describe("SSR module ID normalization", () => {
  it("normalizes project files to the client manifest's root-relative form", () => {
    expect(normalizeSsrModuleId("/project/src/pages/Home.tsx?import", "/project")).toBe(
      "src/pages/Home.tsx",
    );
    expect(normalizeSsrModuleId("./src/pages/Home.tsx", "/project")).toBe(
      "src/pages/Home.tsx",
    );
    expect(normalizeSsrModuleId("/src/pages/Home.tsx", "/project")).toBe(
      "/src/pages/Home.tsx",
    );
  });

  it("keeps external absolute IDs and rejects empty or virtual IDs", () => {
    expect(normalizeSsrModuleId("/shared/Page.tsx", "/project")).toBe("/shared/Page.tsx");
    expect(normalizeSsrModuleId("\0virtual:page", "/project")).toBeUndefined();
    expect(normalizeSsrModuleId("", "/project")).toBeUndefined();
  });
});

describe("SSR preload assets", () => {
  it("collects JavaScript and CSS assets from reached modules only", () => {
    const assets = getSsrPreloadAssets(
      ["/src/pages/Home.tsx?import", "./src/components/Card.tsx", "src/missing.ts"],
      {
        "src/pages/Home.tsx": [
          "assets/home.js",
          "assets/shared.js",
          "assets/home.css",
          "assets/font.woff2",
        ],
        "src/components/Card.tsx": [
          "assets/shared.js",
          "assets/card.mjs",
          "assets/card.css?direct",
          "assets/card.cjs",
        ],
      },
    );

    expect(assets).toEqual({
      js: ["assets/home.js", "assets/shared.js", "assets/card.mjs", "assets/card.cjs"],
      css: ["assets/home.css", "assets/card.css?direct"],
    });
  });

  it("returns empty assets when there is no manifest or no matching module", () => {
    expect(getSsrPreloadAssets(["src/Home.tsx"], null)).toEqual({ js: [], css: [] });
    expect(getSsrPreloadAssets(["src/Home.tsx"], {})).toEqual({ js: [], css: [] });
  });
});

describe("Vynn SSR preload transform", () => {
  function getTransform() {
    const plugin = vynnSsrPreloadPlugin();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root: "/project" });
    const transform = plugin.transform as (
      this: {
        resolve(
          source: string,
          importer: string,
          options: { skipSelf: boolean },
        ): Promise<{ id: string } | null>;
      },
      code: string,
      id: string,
    ) => Promise<{ code: string; map: null } | null>;

    return { plugin, transform };
  }

  it("enables the client SSR manifest only for client builds", () => {
    const { plugin } = getTransform();
    const config = plugin.config as (
      this: PluginContext,
      config: Record<string, unknown>,
      env: { command: "serve" | "build"; isSsrBuild: boolean },
    ) => Record<string, unknown> | null;

    expect(config.call({}, {}, { command: "build", isSsrBuild: false })).toEqual({
      build: { ssrManifest: true },
    });
    expect(config.call({}, {}, { command: "build", isSsrBuild: true })).toBeNull();
    expect(config.call({}, {}, { command: "serve", isSsrBuild: false })).toBeNull();
  });

  it("adds a resolved module ID to aliased lazy imports", async () => {
    const { transform } = getTransform();
    const source = 'import { lazy as load } from "vynn"; const Page = load(() => import("./Page.tsx"));';
    const resolve = vi.fn(async () => ({ id: "/project/src/Page.tsx" }));

    const result = await transform.call({ resolve }, source, "/project/src/routes.ts");

    expect(resolve).toHaveBeenCalledWith("./Page.tsx", "/project/src/routes.ts", {
      skipSelf: true,
    });
    expect(result?.code).toContain('load(() => import("./Page.tsx"), undefined, "src/Page.tsx")');
  });

  it("adds a resolved module ID to lazy imports from vynn-rewrite", async () => {
    const { transform } = getTransform();
    const source =
      'import { Await, lazy as load } from "vynn-rewrite"; const Page = load(() => import("./forms/page.tsx"));';
    const resolve = vi.fn(async () => ({ id: "/project/src/pages/forms/page.tsx" }));

    const result = await transform.call({ resolve }, source, "/project/src/pages/index.tsx");

    expect(resolve).toHaveBeenCalledWith("./forms/page.tsx", "/project/src/pages/index.tsx", {
      skipSelf: true,
    });
    expect(result?.code).toContain(
      'load(() => import("./forms/page.tsx"), undefined, "src/pages/forms/page.tsx")',
    );
  });

  it("adds the module ID after existing lazy options", async () => {
    const { transform } = getTransform();
    const source =
      'import { lazy } from "vynn"; const Page = lazy(function loadPage() { return import("./Page.tsx"); }, { preload: true });';

    const result = await transform.call(
      { resolve: async () => ({ id: "/project/src/Page.tsx" }) },
      source,
      "/project/src/routes.ts",
    );

    expect(result?.code).toContain('{ preload: true }, "src/Page.tsx"');
  });

  it("leaves files untouched when they cannot contain a Vynn lazy import", async () => {
    const { transform } = getTransform();

    expect(await transform.call({}, 'const text = "lazy import(";', "/project/src/App.tsx")).toBeNull();
    expect(
      await transform.call({}, 'import { lazy } from "vynn"; lazy(() => import("./Page"));', "\0virtual:app.tsx"),
    ).toBeNull();
    expect(
      await transform.call({}, 'import { lazy } from "vynn"; lazy(() => import("./Page"));', "/project/src/App.json"),
    ).toBeNull();
    expect(
      await transform.call({}, 'import { lazy } from "vynn"; lazy(() => import("./Page"));', "/project/src/App.tsx"),
    ).toBeNull();
  });

  it("does not instrument a lazy name imported from another module", async () => {
    const { transform } = getTransform();

    const result = await transform.call(
      { resolve: vi.fn() },
      'import { lazy } from "somewhere-else"; lazy(() => import("./Page.tsx"));',
      "/project/src/App.tsx",
    );

    expect(result).toBeNull();
  });

  it("ignores loaders with ambiguous or non-static imports", async () => {
    const { transform } = getTransform();
    const resolve = vi.fn(async () => ({ id: "/project/src/Page.tsx" }));
    const source = [
      'import { lazy } from "vynn";',
      'lazy(() => Promise.all([import("./A.tsx"), import("./B.tsx")]));',
      "lazy(() => import(pagePath));",
      "lazy(() => import(\"./A.tsx\"), {}, {});",
      "lazy(pageLoader);",
      "lazy();",
    ].join("\n");

    const result = await transform.call({ resolve }, source, "/project/src/App.tsx");

    expect(result).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("keeps the original source when resolution fails or returns no ID", async () => {
    const { transform } = getTransform();
    const source = 'import { lazy } from "vynn"; lazy(() => import("./Page.tsx"));';

    await expect(
      transform.call({ resolve: async () => null }, source, "/project/src/App.tsx"),
    ).resolves.toBeNull();
    await expect(
      transform.call(
        {
          resolve: async () => {
            throw new Error("unresolved");
          },
        },
        source,
        "/project/src/App.tsx",
      ),
    ).resolves.toBeNull();
  });

  it("ignores invalid source so Vite can report the parser error", async () => {
    const { transform } = getTransform();

    const result = await transform.call(
      {},
      'import { lazy } from "vynn"; const Page = lazy(() => import("unterminated);',
      "/project/src/App.tsx",
    );

    expect(result).toBeNull();
  });
});

type PluginContext = Record<string, never>;
