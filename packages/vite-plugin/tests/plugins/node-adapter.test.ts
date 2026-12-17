import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { Plugin, ResolvedConfig } from "vite";

import { vynnNodeAdapterPlugin } from "../../src/plugins/node-adapter.ts";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "vynn-node-adapter-"));
  directories.push(directory);
  return directory;
}

function resolveConfig(plugin: Plugin, config: Record<string, unknown>): void {
  const hook = plugin.configResolved as (config: ResolvedConfig) => void;
  hook.call(plugin, config as unknown as ResolvedConfig);
}

function writeBundleHook(plugin: Plugin) {
  return plugin.writeBundle as (
    this: {
      environment?: {
        config?: {
          consumer?: string;
          build?: { outDir?: string };
        };
      };
      error(message: string): never;
    },
    options: { dir?: string },
  ) => Promise<void>;
}

describe("Vynn Node server adapter", () => {
  it("emits the Node entry, declarations, and module package metadata for a server build", async () => {
    const root = createDirectory();
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, {
      command: "build",
      root,
      plugins: [],
    });

    await writeBundleHook(plugin).call(
      {
        environment: {
          config: {
            consumer: "server",
            build: { outDir: "dist/server" },
          },
        },
        error(message) {
          throw new Error(message);
        },
      },
      { dir: "dist/server" },
    );

    const output = resolve(root, "dist/server");
    const entry = readFileSync(join(output, "node.js"), "utf8");
    const declarations = readFileSync(join(output, "node.d.ts"), "utf8");
    const packageJson = JSON.parse(readFileSync(join(output, "package.json"), "utf8")) as {
      type: string;
    };

    expect(entry).toContain('from "@@vynn/server/node"');
    expect(entry).toContain('from "./index.js"');
    expect(entry).toContain("createNodeListener(handleRequest, options)");
    expect(declarations).toContain("NodeListenerOptions");
    expect(packageJson).toEqual({ type: "module" });
  });

  it("supports an absolute output directory", async () => {
    const root = createDirectory();
    const output = join(root, "absolute-server");
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, { command: "build", root, plugins: [] });

    await writeBundleHook(plugin).call(
      {
        environment: { config: { consumer: "server" } },
        error(message) {
          throw new Error(message);
        },
      },
      { dir: output },
    );

    expect(readFileSync(join(output, "node.js"), "utf8")).toContain("createNodeListener");
  });

  it("does nothing outside a server build", async () => {
    const root = createDirectory();
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, { command: "serve", root, plugins: [] });

    await writeBundleHook(plugin).call(
      {
        environment: { config: { consumer: "server" } },
        error(message) {
          throw new Error(message);
        },
      },
      {},
    );

    expect(() => readFileSync(join(root, "dist/server/node.js"), "utf8")).toThrow();
  });

  it("does not emit files for the client environment", async () => {
    const root = createDirectory();
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, { command: "build", root, plugins: [] });

    await writeBundleHook(plugin).call(
      {
        environment: { config: { consumer: "client", build: { outDir: "dist/client" } } },
        error(message) {
          throw new Error(message);
        },
      },
      { dir: "dist/client" },
    );

    expect(() => readFileSync(join(root, "dist/client/node.js"), "utf8")).toThrow();
  });

  it("does not compete with an external deployment integration", async () => {
    const root = createDirectory();
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, {
      command: "build",
      root,
      plugins: [{ name: "external-host", buildApp: {} }],
    });

    await writeBundleHook(plugin).call(
      {
        environment: { config: { consumer: "server" } },
        error(message) {
          throw new Error(message);
        },
      },
      { dir: "dist/server" },
    );

    expect(() => readFileSync(join(root, "dist/server/node.js"), "utf8")).toThrow();
  });

  it("reports a missing server output directory", async () => {
    const root = createDirectory();
    const plugin = vynnNodeAdapterPlugin();
    resolveConfig(plugin, { command: "build", root, plugins: [] });

    await expect(
      writeBundleHook(plugin).call(
        {
          environment: { config: { consumer: "server" } },
          error(message) {
            throw new Error(message);
          },
        },
        {},
      ),
    ).rejects.toThrow("Could not determine the SSR output directory");
  });
});
