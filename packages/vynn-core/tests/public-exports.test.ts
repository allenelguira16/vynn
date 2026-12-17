import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as core from "../src/index";
import * as reactivity from "../src/reactivity/index";
import * as render from "../src/render/index";

const packageExports = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).exports as Record<string, Record<string, unknown>>;

const developmentExportTargets: Record<string, unknown> = {
  ".": { browser: "./dist/dev/client/index.js", node: "./dist/dev/server/index.js" },
  "./jsx-runtime": {
    browser: "./dist/dev/client/jsx-runtime.js",
    node: "./dist/dev/server/jsx-runtime.js",
  },
  "./render": { browser: "./dist/dev/client/render.js", node: "./dist/dev/server/render.js" },
  "./internal/*": {
    browser: "./dist/dev/client/internal/*.js",
    node: "./dist/dev/server/internal/*.js",
  },
};

describe("public runtime entry points", () => {
  it("keeps client and server runtimes in separate packages", () => {
    expect(packageExports).not.toHaveProperty("./client");
    expect(packageExports).not.toHaveProperty("./server");
    expect(packageExports).not.toHaveProperty("./server/node");
    expect(packageExports).not.toHaveProperty("./server-functions/client");
    expect(packageExports).not.toHaveProperty("./server-functions/server");
  });

  it("routes development imports to development artifacts before production fallbacks", () => {
    for (const [subpath, expected] of Object.entries(developmentExportTargets)) {
      const conditions = packageExports[subpath];
      expect(conditions?.development, subpath).toEqual(expected);
      const keys = Object.keys(conditions ?? {});
      const developmentIndex = keys.indexOf("development");
      const fallbackIndex = keys.findIndex((key) =>
        ["browser", "node", "import"].includes(key),
      );
      expect(developmentIndex, subpath).toBeGreaterThan(-1);
      expect(fallbackIndex, subpath).toBeGreaterThan(-1);
      expect(developmentIndex, subpath).toBeLessThan(fallbackIndex);
    }
  });

  it("exposes the core framework API", () => {
    expect(core.$state).toBeTypeOf("function");
    expect(core.$computed).toBeTypeOf("function");
    expect(core.$store).toBeTypeOf("function");
    expect(core.$effect).toBeTypeOf("function");
    expect(core.Await).toBeTypeOf("function");
    expect(core.Catch).toBeTypeOf("function");
    expect(core.Portal).toBeTypeOf("function");
  });

  it("exposes the reactive and renderer package subpaths", () => {
    expect(reactivity.$state).toBe(core.$state);
    expect(reactivity.$computed).toBe(core.$computed);
    expect(render.$template).toBeTypeOf("function");
    expect(render.$for).toBeTypeOf("function");
    expect(render.$insert).toBeTypeOf("function");
  });
});
