import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Plugin, PreviewServer, ResolvedConfig, UserConfig, ViteDevServer } from "vite";

import { VYNN_SSR_HANDLER_ID } from "../../../src/host.ts";
import { vynnAppPlugin } from "../../../src/plugins/app/index.ts";
import {
  CLIENT_ENTRY_ID,
  RESOLVED_CLIENT_ENTRY_ID,
  RESOLVED_SERVER_ENTRY_ID,
  RESOLVED_SSR_HANDLER_ID,
  SERVER_ENTRY_ID,
  SSR_HANDLER_ID,
} from "../../../src/plugins/app/shared.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function createProject(files: Record<string, string> = { "src/App.tsx": "export default function App() {}" }) {
  const root = mkdtempSync(join(tmpdir(), "vynn-app-plugin-"));
  roots.push(root);

  for (const [path, source] of Object.entries(files)) {
    const absolutePath = join(root, path);
    mkdirSync(join(absolutePath, ".."), { recursive: true });
    writeFileSync(absolutePath, source, "utf8");
  }

  return root;
}

function createResolvedConfig(
  root: string,
  overrides: Record<string, unknown> = {},
): ResolvedConfig {
  return {
    root,
    base: "/",
    command: "serve",
    plugins: [],
    build: { outDir: "dist", ssr: false },
    environments: {
      client: { build: { outDir: "dist/client" } },
      ssr: { consumer: "server", build: { outDir: "dist/server" } },
    },
    ...overrides,
  } as unknown as ResolvedConfig;
}

function runConfig(
  plugin: Plugin,
  root: string,
  env: {
    command: "serve" | "build";
    isSsrBuild: boolean;
    isPreview: boolean;
  },
  userConfig: Omit<UserConfig, "root" | "plugins"> = {},
): Omit<UserConfig, "plugins"> | null {
  const hook = plugin.config as (
    userConfig: UserConfig,
    env: typeof env,
  ) => Omit<UserConfig, "plugins"> | null;
  return hook.call(plugin, { ...userConfig, root }, env);
}

function resolvePluginConfig(plugin: Plugin, config: ResolvedConfig): void {
  const hook = plugin.configResolved as (config: ResolvedConfig) => void;
  hook.call(plugin, config);
}

function getLoad(plugin: Plugin) {
  return plugin.load as (
    this: {
      environment?: { config?: { consumer?: string } };
      error(message: string): never;
    },
    id: string,
  ) => Promise<string | null>;
}

type AppMiddleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: Error) => void,
) => void;

type RecordedResponse = ServerResponse & {
  body: string;
  headers: Map<string, string>;
  ended: Promise<void>;
};

function createIncomingRequest(
  url: string,
  accept = "text/html",
  method = "GET",
): IncomingMessage {
  return {
    url,
    method,
    headers: {
      host: "app.test",
      accept,
    },
    socket: { encrypted: false },
  } as unknown as IncomingMessage;
}

function createRecordedResponse(): RecordedResponse {
  let resolveEnd!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnd = resolve;
  });
  const chunks: string[] = [];
  const headers = new Map<string, string>();
  const response = Object.assign(new EventEmitter(), {
    statusCode: 0,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    body: "",
    headers,
    ended,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
    },
    write(chunk: string | Uint8Array) {
      this.headersSent = true;
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      return true;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk) chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      this.body = chunks.join("");
      this.headersSent = true;
      this.writableEnded = true;
      resolveEnd();
    },
    destroy() {
      this.destroyed = true;
      this.emit("close");
      resolveEnd();
    },
  });

  return response as unknown as RecordedResponse;
}

async function callMiddleware(
  middleware: AppMiddleware,
  url: string,
  accept = "text/html",
): Promise<
  | { kind: "response"; response: RecordedResponse }
  | { kind: "next"; error?: Error; response: RecordedResponse }
> {
  const response = createRecordedResponse();
  let resolveNext!: (error?: Error) => void;
  const nextCalled = new Promise<Error | undefined>((resolve) => {
    resolveNext = resolve;
  });

  middleware(createIncomingRequest(url, accept), response, (error) => resolveNext(error));

  return Promise.race([
    response.ended.then(() => ({ kind: "response" as const, response })),
    nextCalled.then((error) => ({ kind: "next" as const, error, response })),
  ]);
}

describe("Vynn app configuration", () => {
  it("configures client and SSR environments for development and production", () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "string" });

    const devConfig = runConfig(plugin, root, {
      command: "serve",
      isSsrBuild: false,
      isPreview: false,
    });

    expect(devConfig?.appType).toBe("custom");
    expect(devConfig?.environments?.client?.build?.outDir).toBe("dist/client");
    expect(devConfig?.environments?.client?.build?.ssrManifest).toBe(true);
    expect(devConfig?.environments?.ssr?.build?.outDir).toBe("dist/server");
    expect(devConfig?.environments?.ssr?.build?.copyPublicDir).toBe(false);
    expect(devConfig?.ssr?.resolve?.conditions).toEqual([
      "node",
      "module",
      "development|production",
    ]);
    expect(devConfig?.optimizeDeps?.entries).toEqual(["src/App.tsx"]);

    const buildConfig = runConfig(plugin, root, {
      command: "build",
      isSsrBuild: false,
      isPreview: false,
    });

    expect(buildConfig?.builder).toEqual({});
    expect(buildConfig?.optimizeDeps).toBeUndefined();
  });

  it("prepends Node conditions while preserving custom SSR export conditions", () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    const config = runConfig(
      plugin,
      root,
      { command: "serve", isSsrBuild: false, isPreview: false },
      {
        ssr: {
          resolve: {
            conditions: ["browser", "custom", "node"],
          },
        },
      },
    );

    expect(config?.ssr?.resolve?.conditions).toEqual([
      "node",
      "module",
      "development|production",
      "custom",
    ]);
  });

  it("configures client-only development and production builds", () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });

    const devConfig = runConfig(plugin, root, {
      command: "serve",
      isSsrBuild: false,
      isPreview: false,
    });

    expect(devConfig?.build?.outDir).toBe("dist/client");
    expect(devConfig?.optimizeDeps?.entries).toEqual(["src/App.tsx"]);

    const buildConfig = runConfig(plugin, root, {
      command: "build",
      isSsrBuild: false,
      isPreview: false,
    });

    expect(buildConfig?.build?.manifest).toBe(true);
    expect(buildConfig?.optimizeDeps).toBeUndefined();
  });

  it("preserves user-defined dependency optimization entries for CSR and SSR", () => {
    const root = createProject();
    const serve = {
      command: "serve" as const,
      isSsrBuild: false,
      isPreview: false,
    };

    const clientPlugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    const clientConfig = runConfig(clientPlugin, root, serve, {
      optimizeDeps: {
        entries: ["src/admin.ts", "src/App.tsx"],
        include: ["linked-package"],
      },
    });

    expect(clientConfig?.optimizeDeps?.entries).toEqual([
      "src/admin.ts",
      "src/App.tsx",
    ]);

    const serverPlugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    const serverConfig = runConfig(serverPlugin, root, serve, {
      optimizeDeps: {
        entries: "src/worker.ts",
        exclude: ["legacy-package"],
      },
    });

    expect(serverConfig?.optimizeDeps?.entries).toEqual([
      "src/worker.ts",
      "src/App.tsx",
    ]);
  });

  it("returns early for the standalone CSR SSR build", () => {
    const plugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });

    expect(
      runConfig(plugin, process.cwd(), {
        command: "build",
        isSsrBuild: true,
        isPreview: false,
      }),
    ).toBeNull();
  });

  it("returns preview configuration for CSR and SSR apps", () => {
    const root = createProject();
    const clientPlugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    const serverPlugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });

    expect(
      runConfig(clientPlugin, root, {
        command: "serve",
        isSsrBuild: false,
        isPreview: true,
      }),
    ).toEqual({
      appType: "spa",
      build: { outDir: "dist/client" },
    });

    expect(
      runConfig(serverPlugin, root, {
        command: "serve",
        isSsrBuild: false,
        isPreview: true,
      }),
    ).toEqual({
      appType: "custom",
      build: { outDir: "dist/client" },
      environments: { ssr: { build: { outDir: "dist/server" } } },
    });
  });

  it("preserves existing SSR noExternal settings and adds Vynn runtime packages", () => {
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    const configEnvironment = plugin.configEnvironment as (
      name: string,
      config: {
        consumer?: string;
        resolve?: { noExternal?: unknown; conditions?: string[] };
      },
    ) => void;

    const missing = {};
    configEnvironment.call(plugin, "ssr", missing);
    expect(missing).toEqual({
      consumer: "server",
      resolve: {
        conditions: ["node"],
        noExternal: ["vynn", "vynn-router"],
      },
    });

    const existing = { resolve: { noExternal: ["react", "react-dom"] } };
    configEnvironment.call(plugin, "ssr", existing);
    expect(existing.resolve?.conditions).toEqual(["node"]);
    expect(existing.resolve?.noExternal).toEqual([
      "react",
      "react-dom",
      "vynn",
      "vynn-router",
    ]);

    const browserFirst = { resolve: { conditions: ["browser", "module"] } };
    configEnvironment.call(plugin, "ssr", browserFirst);
    expect(browserFirst.resolve.conditions).toEqual(["node", "module"]);

    const externalAll = { resolve: { noExternal: true } };
    configEnvironment.call(plugin, "ssr", externalAll);
    expect(externalAll.resolve?.noExternal).toBe(true);

    const client = {};
    configEnvironment.call(plugin, "client", client);
    expect(client).toEqual({});
  });
});

describe("Vynn app virtual entries", () => {
  it("resolves virtual entry IDs and preserves query suffixes", () => {
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    const resolveId = plugin.resolveId as (id: string) => string | null;

    expect(resolveId(CLIENT_ENTRY_ID)).toBe(RESOLVED_CLIENT_ENTRY_ID);
    expect(resolveId(`${CLIENT_ENTRY_ID}?v=1`)).toBe(`${RESOLVED_CLIENT_ENTRY_ID}?v=1`);
    expect(resolveId(SERVER_ENTRY_ID)).toBe(RESOLVED_SERVER_ENTRY_ID);
    expect(resolveId(`${SERVER_ENTRY_ID}?mode=async`)).toBe(
      `${RESOLVED_SERVER_ENTRY_ID}?mode=async`,
    );
    expect(resolveId(SSR_HANDLER_ID)).toBe(RESOLVED_SSR_HANDLER_ID);
    expect(resolveId("some/other/module")).toBeNull();
  });

  it("loads generated client and server entries with the configured render mode", async () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "string" });

    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    const load = getLoad(plugin);
    const client = await load.call({}, RESOLVED_CLIENT_ENTRY_ID);
    const server = await load.call({}, RESOLVED_SERVER_ENTRY_ID);

    expect(client).toContain('from "vynn/client"');
    expect(client).toContain("hydrateToDOM");
    expect(server).toContain('renderToServer(() => App({ url }), "string", request)');
    await expect(load.call({}, "unrelated")).resolves.toBeNull();
  });

  it("loads authored server entries and declines to load a server entry for CSR", async () => {
    const root = createProject({
      "src/App.tsx": "export default function App() {}",
      "src/entry-server.ts": "export function render() {}",
    });
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });

    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    const server = await getLoad(plugin).call({}, RESOLVED_SERVER_ENTRY_ID);
    expect(server).toContain("entry-server module must export render(url, mode, request?)");
    expect(server).toContain('serverModule.render(url, "stream", request)');

    const clientOnly = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    runConfig(clientOnly, root, {
      command: "serve",
      isSsrBuild: false,
      isPreview: false,
    });
    resolvePluginConfig(clientOnly, createResolvedConfig(root));

    await expect(getLoad(clientOnly).call({}, RESOLVED_SERVER_ENTRY_ID)).resolves.toBeNull();
  });

  it("loads the SSR handler with development options and validates SSR mode", async () => {
    const root = createProject({
      "src/App.tsx": "export default function App() {}",
      "src/middleware.ts": "export default () => {}",
    });
    const plugin = vynnAppPlugin({
      ssr: true,
      ssrMode: "string",
      serverFunctions: { endpoint: "/rpc" },
    });

    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, { base: "/base/" }),
    );

    const code = await getLoad(plugin).call(
      { environment: { config: { consumer: "server" } } },
      RESOLVED_SSR_HANDLER_ID,
    );

    expect(code).toContain('const BASE = "/base/"');
    expect(code).toContain('from "virtual:vynn/server-functions"');
    expect(code).toContain(`import middleware from "${root.replaceAll("\\", "/")}/src/middleware.ts"`);

    const clientOnly = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    const error = vi.fn((message: string): never => {
      throw new Error(message);
    });

    await expect(
      getLoad(clientOnly).call({ error }, RESOLVED_SSR_HANDLER_ID),
    ).rejects.toThrow("only available when vynn({ ssr: true }) is enabled");
  });
});

describe("Vynn app HMR and client output", () => {
  it("restarts the dev server once when the root app changes", async () => {
    const root = createProject();
    const appFile = resolve(root, "src", "App.tsx");
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });

    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    const hook = (plugin.hotUpdate as { handler: Function }).handler;
    let resolveRestart!: () => void;
    const restartPromise = new Promise<void>((resolve) => {
      resolveRestart = resolve;
    });
    const restart = vi.fn(() => restartPromise);
    const context = { environment: { name: "client" } };
    const update = { file: appFile, server: { restart, config: { logger: { error: vi.fn() } } } };

    expect(hook.call(context, update)).toEqual([]);
    expect(hook.call(context, update)).toEqual([]);
    expect(restart).toHaveBeenCalledOnce();

    resolveRestart();
    await restartPromise;
    await Promise.resolve();
  });

  it("does not restart for other files, server-environment updates, or build updates", () => {
    const root = createProject();
    const appFile = resolve(root, "src", "App.tsx");
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });

    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    const hook = (plugin.hotUpdate as { handler: Function }).handler;
    const server = { restart: vi.fn(), config: { logger: { error: vi.fn() } } };

    expect(hook.call({ environment: { name: "client" } }, { file: appFile + ".map", server })).toBeUndefined();
    expect(hook.call({ environment: { name: "ssr" } }, { file: appFile, server })).toEqual([]);
    expect(server.restart).not.toHaveBeenCalled();

    const buildPlugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    runConfig(buildPlugin, root, { command: "build", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(buildPlugin, createResolvedConfig(root, { command: "build" }));
    const buildHook = (buildPlugin.hotUpdate as { handler: Function }).handler;

    expect(
      buildHook.call(
        { environment: { name: "client" } },
        { file: appFile, server },
      ),
    ).toBeUndefined();
  });

  it("writes a built client shell from the Vite manifest", async () => {
    const root = createProject();
    const output = join(root, "dist", "client");
    mkdirSync(join(output, ".vite"), { recursive: true });
    writeFileSync(
      join(output, ".vite", "manifest.json"),
      JSON.stringify({
        "src/App.tsx": {
          file: "assets/app.js",
          name: "client",
          isEntry: true,
          css: ["assets/app.css"],
        },
      }),
      "utf8",
    );

    const plugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, {
        command: "build",
        base: "/app/",
        environments: { client: { build: { outDir: "dist/client" } } },
      }),
    );

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer: string; build: { ssr: boolean } } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: "client", build: { ssr: false } } } },
      { dir: output },
    );

    const html = readFileSync(join(output, "index.html"), "utf8");
    expect(html).toContain('src="/app/assets/app.js"');
    expect(html).toContain('href="/app/assets/app.css"');
  });

  it("does not write a client shell for SSR, server, or SSR sub-builds", async () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer: string; build: { ssr: boolean } } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: "client", build: { ssr: false } } } },
      {},
    );

    expect(existsSync(join(root, "dist", "client", "index.html"))).toBe(false);

    const clientPlugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    resolvePluginConfig(clientPlugin, createResolvedConfig(root));
    const clientWriteBundle = clientPlugin.writeBundle as typeof writeBundle;

    await clientWriteBundle.call(
      { environment: { config: { consumer: "server", build: { ssr: true } } } },
      {},
    );
    await clientWriteBundle.call(
      { environment: { config: { consumer: "client", build: { ssr: true } } } },
      {},
    );

    expect(existsSync(join(root, "dist", "client", "index.html"))).toBe(false);
  });
});


describe("Vynn app development request handling", () => {
  it("passes subresources and Vite internals through, then serves a CSR document shell", async () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: false, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { server: { headers: { "x-vite-header": "dev" } } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      environments: { ssr: {} },
    } as unknown as ViteDevServer;

    const hook = plugin.configureServer as (
      server: ViteDevServer,
    ) => void | (() => void);
    const postHook = hook.call(plugin, server);
    postHook?.();
    expect(middleware).toBeTypeOf("function");

    const asset = await callMiddleware(middleware!, "/@vite/client");
    expect(asset.kind).toBe("next");

    const image = await callMiddleware(middleware!, "/photo.png", "image/png");
    expect(image.kind).toBe("next");

    const document = await callMiddleware(middleware!, "/account");
    expect(document.kind).toBe("response");
    if (document.kind !== "response") return;
    expect(document.response.statusCode).toBe(200);
    expect(document.response.headers.get("content-type")).toContain("text/html");
    expect(document.response.headers.get("x-vite-header")).toBe("dev");
    expect(document.response.body).toContain("/@vite/client");
    expect(document.response.body).toContain("virtual:vynn/client-entry");
  });

  it("renders SSR documents through the Vite module runner and applies the configured base", async () => {
    const root = createProject();
    const runner = {
      import: vi.fn(async () => ({
        handleRequest: async (request: Request) =>
          new Response(`${new URL(request.url).pathname}${new URL(request.url).search}`),
      })),
    };
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root, { base: "/base/" }));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { server: { headers: {} } },
      environments: { ssr: { runner } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      ssrFixStacktrace: vi.fn(),
    } as unknown as ViteDevServer;

    const hook = plugin.configureServer as (
      server: ViteDevServer,
    ) => void | (() => void);
    hook.call(plugin, server)?.();

    const document = await callMiddleware(middleware!, "/account?sort=name");
    expect(document.kind).toBe("response");
    if (document.kind !== "response") return;
    expect(document.response.body).toBe("/base/account?sort=name");
    expect(runner.import).toHaveBeenCalledWith(VYNN_SSR_HANDLER_ID);
  });

  it("writes a Web Response thrown by the SSR handler and forwards ordinary failures", async () => {
    const root = createProject();
    const responseRunner = {
      import: async () => ({
        handleRequest: async () => {
          throw new Response("teapot", { status: 418 });
        },
      }),
    };
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { server: { headers: {} } },
      environments: { ssr: { runner: responseRunner } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      ssrFixStacktrace: vi.fn(),
    } as unknown as ViteDevServer;
    const hook = plugin.configureServer as (
      server: ViteDevServer,
    ) => void | (() => void);
    hook.call(plugin, server)?.();

    const thrownResponse = await callMiddleware(middleware!, "/error");
    expect(thrownResponse.kind).toBe("response");
    if (thrownResponse.kind === "response") {
      expect(thrownResponse.response.statusCode).toBe(418);
      expect(thrownResponse.response.body).toBe("teapot");
    }

    const ordinaryPlugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(ordinaryPlugin, createResolvedConfig(root));
    const ordinaryError = new Error("render failed");
    const ordinaryServer = {
      config: { server: { headers: {} } },
      environments: {
        ssr: { runner: { import: async () => ({ handleRequest: async () => { throw ordinaryError; } }) } },
      },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      ssrFixStacktrace: vi.fn(),
    } as unknown as ViteDevServer;
    const ordinaryHook = ordinaryPlugin.configureServer as (
      server: ViteDevServer,
    ) => void | (() => void);
    ordinaryHook.call(ordinaryPlugin, ordinaryServer)?.();

    const forwarded = await callMiddleware(middleware!, "/broken");
    expect(forwarded.kind).toBe("next");
    if (forwarded.kind === "next") expect(forwarded.error).toBe(ordinaryError);
    expect(ordinaryServer.ssrFixStacktrace).toHaveBeenCalledWith(ordinaryError);
  });

  it("registers CSS entries before leaving request dispatch to an external host", () => {
    const root = createProject();
    const registerEntryUrl = vi.fn();
    const ssrCss = {
      plugin: { name: "vynn:ssr-css" },
      registerEntryUrl,
      getCssLinks: vi.fn(async () => []),
    };
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream", ssrCss });
    runConfig(plugin, root, { command: "serve", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, {
        plugins: [{ name: "external-deployment", buildApp: {} }],
      }),
    );

    const server = {
      config: { server: { headers: {} } },
      environments: { ssr: {} },
      middlewares: { use: vi.fn() },
    } as unknown as ViteDevServer;
    const hook = plugin.configureServer as (server: ViteDevServer) => void;
    expect(hook.call(plugin, server)).toBeUndefined();
    expect(registerEntryUrl).toHaveBeenCalledWith("/src/App.tsx");
    expect(server.middlewares.use).not.toHaveBeenCalled();
  });
});

describe("Vynn app preview request handling", () => {
  it("dispatches built SSR documents and server-function requests through the preview handler", async () => {
    const root = createProject();
    const serverOutput = join(root, "dist", "server");
    mkdirSync(serverOutput, { recursive: true });
    writeFileSync(join(serverOutput, "package.json"), JSON.stringify({ type: "module" }), "utf8");
    writeFileSync(
      join(serverOutput, "index.js"),
      `export async function handleRequest(request) {
        return new Response(new URL(request.url).pathname);
      }`,
      "utf8",
    );

    const plugin = vynnAppPlugin({
      ssr: true,
      ssrMode: "stream",
      serverFunctions: { endpoint: "/rpc" },
    });
    resolvePluginConfig(plugin, createResolvedConfig(root, { base: "/base/" }));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { preview: { headers: { "x-preview": "yes" } } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
    } as unknown as PreviewServer;
    const hook = plugin.configurePreviewServer as (
      server: PreviewServer,
    ) => void | (() => void);
    hook.call(plugin, server)?.();

    const asset = await callMiddleware(middleware!, "/@vite/client", "text/html");
    expect(asset.kind).toBe("next");

    // Vite strips "/base/" before preview post-hook middleware runs.
    const rpc = await callMiddleware(middleware!, "/rpc", "application/json");
    expect(rpc.kind).toBe("response");
    if (rpc.kind === "response") {
      expect(rpc.response.body).toBe("/base/rpc");
      expect(rpc.response.headers.get("x-preview")).toBe("yes");
    }
  });

  it("reports a missing built SSR handler through the preview middleware", async () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { preview: { headers: {} } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
    } as unknown as PreviewServer;
    const hook = plugin.configurePreviewServer as (
      server: PreviewServer,
    ) => void | (() => void);
    hook.call(plugin, server)?.();

    const result = await callMiddleware(middleware!, "/missing");
    expect(result.kind).toBe("next");
    if (result.kind === "next") {
      expect(result.error?.message).toContain("Cannot find module");
    }
  });

  it("leaves preview dispatch to an external deployment integration", () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, {
        plugins: [{ name: "external-deployment", buildApp: {} }],
      }),
    );

    const server = { middlewares: { use: vi.fn() } } as unknown as PreviewServer;
    const hook = plugin.configurePreviewServer as (server: PreviewServer) => void;
    expect(hook.call(plugin, server)).toBeUndefined();
    expect(server.middlewares.use).not.toHaveBeenCalled();
  });
});


describe("additional Vynn app plugin branches", () => {
  it("loads the built client asset and SSR manifests in the server environment", async () => {
    const root = createProject();
    const clientMetadata = join(root, "dist", "client", ".vite");
    mkdirSync(clientMetadata, { recursive: true });
    writeFileSync(
      join(clientMetadata, "manifest.json"),
      JSON.stringify({
        "src/entry-client.tsx": {
          file: "assets/client.js",
          name: "client",
          isEntry: true,
          css: ["assets/app.css"],
        },
      }),
      "utf8",
    );
    writeFileSync(
      join(clientMetadata, "ssr-manifest.json"),
      JSON.stringify({ "src/App.tsx": ["assets/client.js"] }),
      "utf8",
    );

    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    runConfig(plugin, root, { command: "build", isSsrBuild: false, isPreview: false });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, {
        command: "build",
        base: "/application/",
        build: { outDir: "dist/server", ssr: true },
        environments: {
          client: { build: { outDir: "dist/client" } },
          ssr: { consumer: "server", build: { outDir: "dist/server" } },
        },
      }),
    );

    const code = await getLoad(plugin).call(
      {
        environment: { config: { consumer: "server" } },
        error(message: string): never {
          throw new Error(message);
        },
      },
      RESOLVED_SSR_HANDLER_ID,
    );

    expect(code).toContain('const CLIENT_ENTRY_URL = "/application/assets/client.js";');
    expect(code).toContain('const CSS_ASSETS = ["assets/app.css"];');
    expect(code).toContain('"src/App.tsx":["assets/client.js"]');
  });

  it("destroys a partially written development response when SSR throws", async () => {
    const root = createProject();
    const failure = new Error("render failed after headers");
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { server: { headers: {} } },
      environments: {
        ssr: { runner: { import: async () => ({ handleRequest: async () => { throw failure; } }) } },
      },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      ssrFixStacktrace: vi.fn(),
    } as unknown as ViteDevServer;
    const hook = plugin.configureServer as (server: ViteDevServer) => void | (() => void);
    hook.call(plugin, server)?.();

    const response = createRecordedResponse();
    response.headersSent = true;
    const next = vi.fn();
    middleware!(createIncomingRequest("/broken"), response, next);

    await response.ended;
    expect(response.destroyed).toBe(true);
    expect(next).not.toHaveBeenCalled();
    expect(server.ssrFixStacktrace).not.toHaveBeenCalled();
  });

  it("does not forward development failures after the response has disconnected", async () => {
    const root = createProject();
    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(plugin, createResolvedConfig(root));

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { server: { headers: {} } },
      environments: {
        ssr: { runner: { import: async () => ({ handleRequest: async () => { throw new Error("late"); } }) } },
      },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
      ssrFixStacktrace: vi.fn(),
    } as unknown as ViteDevServer;
    const hook = plugin.configureServer as (server: ViteDevServer) => void | (() => void);
    hook.call(plugin, server)?.();

    const response = createRecordedResponse();
    response.destroyed = true;
    const next = vi.fn();
    middleware!(createIncomingRequest("/broken"), response, next);
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(next).not.toHaveBeenCalled();
    expect(server.ssrFixStacktrace).not.toHaveBeenCalled();
  });
  it("handles preview responses and errors thrown by the built SSR handler", async () => {
    const root = createProject();
    const serverOutput = join(root, "dist", "server");
    mkdirSync(serverOutput, { recursive: true });
    writeFileSync(
      join(serverOutput, "package.json"),
      JSON.stringify({ type: "module" }),
      "utf8",
    );
    writeFileSync(
      join(serverOutput, "index.js"),
      `export async function handleRequest(request) {
        if (new URL(request.url).pathname === "/response") {
          throw new Response("preview response", { status: 418 });
        }
        throw new Error("preview render failed");
      }`,
      "utf8",
    );

    const plugin = vynnAppPlugin({ ssr: true, ssrMode: "stream" });
    resolvePluginConfig(
      plugin,
      createResolvedConfig(root, {
        base: "/",
        environments: {
          ssr: { consumer: "server", build: { outDir: "dist/server" } },
        },
      }),
    );

    let middleware: AppMiddleware | undefined;
    const server = {
      config: { preview: { headers: {} } },
      middlewares: {
        use(callback: AppMiddleware) {
          middleware = callback;
        },
      },
    } as unknown as PreviewServer;
    const hook = plugin.configurePreviewServer as (
      server: PreviewServer,
    ) => void | (() => void);
    hook.call(plugin, server)?.();

    const responseResult = await callMiddleware(middleware!, "/response");
    expect(responseResult.kind).toBe("response");
    if (responseResult.kind === "response") {
      expect(responseResult.response.statusCode).toBe(418);
      expect(responseResult.response.body).toBe("preview response");
    }

    const failedResponse = createRecordedResponse();
    failedResponse.headersSent = true;
    const next = vi.fn();
    middleware!(createIncomingRequest("/broken"), failedResponse, next);
    await failedResponse.ended;

    expect(failedResponse.destroyed).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

});
