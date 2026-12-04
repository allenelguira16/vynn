import { describe, expect, it } from "vitest";

import vynn, { serverFunctions } from "../src/index.ts";

describe("Vynn Vite plugin entry", () => {
  it("registers the file router, JSX transform, and integrated app by default", () => {
    const plugins = vynn();

    expect(plugins.map((plugin) => plugin.name)).toEqual([
      "vynn-file-router",
      "vynn-jsx-transpiler",
      "vynn-app-mode",
    ]);
  });


  it("passes the native-list compiler option to the JSX transform", () => {
    const plugin = vynn({ reactiveLists: false }).find(
      (item) => item.name === "vynn-jsx-transpiler",
    );
    const transform = plugin?.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn JSX transform plugin.");
    }

    const result = transform.call(
      {} as never,
      "function Page() { return <>{rows.map((row) => <li key={row.id}>{row.value}</li>)}</>; }",
      "/project/src/page.tsx",
    );

    expect(result?.code).toContain("rows.map");
    expect(result?.code).not.toContain("_$for");
  });

  it("adds SSR integrations only when SSR is enabled", () => {
    const plugins = vynn({ ssr: true, ssrMode: "string" });

    expect(plugins.map((plugin) => plugin.name)).toEqual([
      "vynn-file-router",
      "vynn-jsx-transpiler",
      "vynn:ssr-css",
      "vynn:ssr-preload-modules",
      "vynn-app-mode",
      "vynn-node-server-adapter",
    ]);
  });

  it("adds server functions without requiring SSR", () => {
    const plugins = vynn({ serverFunctions: true });

    expect(plugins.map((plugin) => plugin.name)).toEqual([
      "vynn-file-router",
      "vynn-jsx-transpiler",
      "vynn-server-functions",
      "vynn-app-mode",
    ]);
  });

  it("marks server functions as app-owned during integrated SSR preview", () => {
    const plugin = vynn({ ssr: true, serverFunctions: true }).find(
      (item) => item.name === "vynn-server-functions",
    );
    expect(plugin).toBeDefined();

    const config = plugin?.config as {
      handler(
        config: { environments?: { ssr?: { build?: { rolldownOptions?: { input?: unknown } } } } },
        env: { isPreview: boolean; isSsrBuild: boolean },
      ): unknown;
    };

    expect(
      config.handler(
        { environments: { ssr: { build: {} } } },
        { isPreview: true, isSsrBuild: false },
      ),
    ).toBeNull();
  });

  it("keeps a disabled server-function plugin registered when explicitly configured", () => {
    const plugins = vynn({
      ssr: true,
      serverFunctions: { enabled: false, endpoint: "/rpc" },
    });

    expect(plugins.map((plugin) => plugin.name)).toContain("vynn-server-functions");
    expect(plugins.map((plugin) => plugin.name)).toContain("vynn-node-server-adapter");
  });

  it("exposes the standalone server-function integration", () => {
    expect(serverFunctions({ endpoint: "/rpc" }).name).toBe("vynn-server-functions");
  });
});
