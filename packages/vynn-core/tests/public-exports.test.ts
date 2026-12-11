import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import * as core from "../src/index";
import * as client from "../src/client/index";
import * as reactivity from "../src/reactivity/index";
import * as render from "../src/render/index";
import * as server from "../src/server/index";
import * as serverFunctions from "../src/server-functions/server";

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
  "./client": "./dist/dev/client/client.js",
  "./server": "./dist/dev/server/server.js",
  "./server/node": "./dist/dev/server/server/node.js",
  "./internal/server-response": {
    browser: "./dist/dev/client/internal/server-response.js",
    node: "./dist/dev/server/internal/server-response.js",
  },
  "./server-functions/client": {
    browser: "./dist/dev/client/server-functions/client.js",
    node: "./dist/dev/server/server-functions/client.js",
  },
  "./server-functions/server": "./dist/dev/server/server-functions/server.js",
};

describe("public runtime entry points", () => {
  it("routes the internal server-response import to a browser-safe client artifact", () => {
    const responseExport = packageExports["./internal/server-response"];

    expect(responseExport?.browser).toBe("./dist/client/internal/server-response.js");
    expect(responseExport?.development).toEqual({
      browser: "./dist/dev/client/internal/server-response.js",
      node: "./dist/dev/server/internal/server-response.js",
    });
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

  it("exposes the package subpath APIs", () => {
    expect(reactivity.$state).toBe(core.$state);
    expect(reactivity.$computed).toBe(core.$computed);
    expect(render.$template).toBeTypeOf("function");
    expect(render.$for).toBeTypeOf("function");
    expect(render.$insert).toBeTypeOf("function");
    expect(client.hydrateToDOM).toBeTypeOf("function");
    expect(client.renderToDOM).toBeTypeOf("function");
    expect(server.renderToServer).toBeTypeOf("function");
    expect(serverFunctions.createServerFunctionHandler).toBeTypeOf("function");
  });
});
