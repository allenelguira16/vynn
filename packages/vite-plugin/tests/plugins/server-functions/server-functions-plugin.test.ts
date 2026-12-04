import type { IncomingMessage, ServerResponse } from "node:http";

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type { ViteDevServer } from "vite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SERVER_FUNCTION_ENDPOINT } from "../../../../vynn-core/src/server-functions/constants.ts";
import { serverFunctions } from "../../../src/index.ts";
import { registerServerFunctionDevMiddleware } from "../../../src/plugins/server-functions/dev-middleware.ts";
import {
  createServerFunctionManifestCode,
  serverFunctionsPlugin,
} from "../../../src/plugins/server-functions/index.ts";
import { makeClientRuntime, makeServerRuntime } from "../../../src/plugins/server-functions/runtime.ts";
import {
  DEFAULT_ENDPOINT,
  RESOLVED_CLIENT_RUNTIME_ID,
  RESOLVED_SERVER_FUNCTIONS_API_ID,
  RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID,
  RESOLVED_SERVER_RUNTIME_ID,
  SERVER_FUNCTIONS_MANIFEST_FILE,
} from "../../../src/plugins/server-functions/shared.ts";



describe("standalone server-function Vite integration", () => {
  it("keeps the Vite endpoint default aligned with the core runtime", () => {
    expect(DEFAULT_ENDPOINT).toBe(DEFAULT_SERVER_FUNCTION_ENDPOINT);
  });

  it("exposes a standalone plugin without requiring Vynn app mode", () => {
    const plugin = serverFunctions({ endpoint: "/rpc" });

    expect(plugin.name).toBe("vynn-server-functions");
  });

  it("configures the framework client runtime with the selected endpoint", () => {
    const code = makeClientRuntime("/rpc");

    expect(code).toContain('from "vynn/server-functions/client"');
    expect(code).toContain('endpoint: "/rpc"');
    expect(code).toContain("createServerReference(id, getCaptures)");
    expect(code).not.toContain("async function invokeServerFunction");
  });

  it("falls back to the default endpoint when no client endpoint is supplied", () => {
    const code = makeClientRuntime(undefined as unknown as string);

    expect(code).toContain('endpoint: "/__vynn/server-function"');
  });

  it("passes captures to extracted implementations in the development handler", async () => {
    let middleware:
      | ((request: IncomingMessage, response: ServerResponse, next: () => void) => void)
      | undefined;
    let handlerOptions: Record<string, unknown> | undefined;
    let resolveHandlerReady!: () => void;
    const handlerReady = new Promise<void>((resolve) => {
      resolveHandlerReady = resolve;
    });

    const server = {
      environments: {
        ssr: {
          runner: {
            import: async () => ({
              createServerFunctionHandler: (options: Record<string, unknown>) => {
                handlerOptions = options;
                resolveHandlerReady();
                return async () => null;
              },
            }),
          },
        },
      },
      middlewares: {
        use: (callback: typeof middleware) => {
          middleware = callback;
        },
      },
    } as unknown as ViteDevServer;

    registerServerFunctionDevMiddleware(server, {
      endpoint: DEFAULT_ENDPOINT,
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    middleware?.(
      {
        url: DEFAULT_ENDPOINT,
        method: "GET",
        headers: { host: "app.test" },
        socket: { encrypted: false },
      } as unknown as IncomingMessage,
      {} as ServerResponse,
      () => undefined,
    );

    await handlerReady;
    expect(handlerOptions).toMatchObject({ resolveWithCaptures: true });
  });

  it("generates a deduplicated static-import manifest for server-function modules", () => {
    const code = createServerFunctionManifestCode([
      "/app/src/actions/users.ts",
      "/app/src/actions/posts.ts",
      "/app/src/actions/users.ts",
    ]);

    expect(code).toContain('import "/app/src/actions/users.ts";');
    expect(code).toContain('import "/app/src/actions/posts.ts";');
    expect(code.match(/import /g)).toHaveLength(2);
    expect(code).toContain("export {};");
  });

  it("uses runtime-registered implementations instead of emitted function chunks", () => {
    const code = makeServerRuntime("/rpc", {
      maxRequestBytes: 1024,
      allowedOrigins: ["https://trusted.test"],
      exposeErrors: false,
      development: false,
    });

    expect(code).toContain('from "vynn/server-functions/server"');
    expect(code).toContain("createServerFunctionHandler");
    expect(code).toContain("createServerReference(implementation, id, getCaptures)");
    expect(code).toContain("resolveWithCaptures: true");
    expect(code).not.toContain("resolveImplementation");
    expect(code).not.toContain("new URL(path, import.meta.url)");
    expect(code).not.toContain("Invalid Vynn server-function entry chunk");
  });


  it("keeps client transforms in the client runtime when the shared plugin also has an SSR build", () => {
    const plugin = serverFunctionsPlugin();
    const configure = plugin.configResolved as unknown as (config: unknown) => void;
    configure.call({}, {
      root: "/project",
      command: "build",
      base: "/",
      build: {
        ssr: true,
        outDir: "dist",
        rolldownOptions: { input: "/project/src/actions.ts" },
      },
      environments: {},
    });

    const transform = plugin.transform as unknown as (
      this: {
        environment: { config: { consumer: string } };
        error(message: string): never;
      },
      source: string,
      id: string,
      options?: { ssr?: boolean },
    ) => { code: string } | null;

    const source = `export const action = () => {
      "use server";
      return true;
    };`;
    const transformFor = (consumer: "client" | "server") =>
      transform.call(
        {
          environment: { config: { consumer } },
          error(message: string): never {
            throw new Error(message);
          },
        },
        source,
        "/project/src/actions.ts",
        { ssr: false },
      );

    const client = transformFor("client");
    const server = transformFor("server");

    expect(client?.code).toContain('from "virtual:vynn/server-functions/client-runtime"');
    expect(client?.code).not.toContain('from "virtual:vynn/server-functions/server-runtime"');
    expect(client?.code).not.toContain("node:async_hooks");
    expect(client?.code).not.toContain('from "virtual:vynn/server-functions"');

    expect(server?.code).toContain('from "virtual:vynn/server-functions/server-runtime"');
    expect(server?.code).toContain('from "virtual:vynn/server-functions"');
    expect(server?.code).not.toContain('from "virtual:vynn/server-functions/client-runtime"');
  });

});


const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function createServerFunctionsProject(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "vynn-server-functions-"));
  projectRoots.push(root);

  for (const [path, source] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, source, "utf8");
  }

  return root;
}

function resolveServerFunctionsConfig(
  plugin: ReturnType<typeof serverFunctionsPlugin>,
  root: string,
  overrides: Record<string, unknown> = {},
): void {
  const configResolved = plugin.configResolved as (config: unknown) => void;
  configResolved.call(plugin, {
    root,
    command: "build",
    mode: "production",
    base: "/base/",
    build: {
      ssr: false,
      outDir: "dist",
      rolldownOptions: { input: "/project/src/entry.ts" },
    },
    environments: {},
    ...overrides,
  });
}

describe("server-function plugin options and configuration", () => {
  it("rejects endpoints that are not absolute pathnames", () => {
    for (const endpoint of ["rpc", "//rpc", "/rpc?mode=1", "/rpc#fragment"]) {
      expect(() => serverFunctionsPlugin({ endpoint })).toThrow(
        "endpoint must be an absolute pathname without a query or hash",
      );
    }
  });

  it("requires a positive safe integer request limit", () => {
    for (const maxRequestBytes of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => serverFunctionsPlugin({ maxRequestBytes })).toThrow(
        "maxRequestBytes must be a positive safe integer",
      );
    }

    expect(() => serverFunctionsPlugin({ maxRequestBytes: 1 })).not.toThrow();
  });


  it("normalizes allowed origins and rejects invalid or unsafe protocols", () => {
    const plugin = serverFunctionsPlugin({
      allowedOrigins: ["https://trusted.example/path", "http://localhost:3000"],
    });
    const load = plugin.load as (id: string) => string | null;
    const resolveId = plugin.resolveId as (id: string) => string | null;

    expect(resolveId("virtual:vynn/server-functions/server-runtime")).toBe(
      RESOLVED_SERVER_RUNTIME_ID,
    );
    expect(
      load(RESOLVED_SERVER_RUNTIME_ID),
    ).toContain('const allowedOrigins = ["https://trusted.example","http://localhost:3000"];');

    expect(() => serverFunctionsPlugin({ allowedOrigins: ["not a URL"] })).toThrow(
      "Invalid allowed origin",
    );
    expect(() => serverFunctionsPlugin({ allowedOrigins: ["ftp://trusted.example"] })).toThrow(
      "Allowed origins must use http or https",
    );
  });

  it("distinguishes standalone server functions from integrated SSR preview", () => {
    const root = createServerFunctionsProject();
    type ConfigHook = {
      handler(
        config: {
          environments?: {
            ssr?: { build?: { rolldownOptions?: { input?: unknown } } };
          };
          build?: { outDir?: string };
        },
        env: { isPreview?: boolean; isSsrBuild?: boolean },
      ): unknown;
    };

    // An unrelated custom SSR environment must not disable standalone RPC preview.
    const standalonePreviewPlugin = serverFunctionsPlugin();
    const standalonePreviewConfig = standalonePreviewPlugin.config as ConfigHook;
    expect(
      standalonePreviewConfig.handler(
        { environments: { ssr: { build: {} } } },
        { isPreview: true, isSsrBuild: false },
      ),
    ).toEqual({
      build: { outDir: join(process.cwd(), "dist", "client"), manifest: true },
    });

    // An integrated Vynn handler still owns server-function preview dispatch.
    const integratedEntryPlugin = serverFunctionsPlugin();
    const integratedEntryConfig = integratedEntryPlugin.config as ConfigHook;
    expect(
      integratedEntryConfig.handler(
        {
          environments: {
            ssr: {
              build: { rolldownOptions: { input: { index: "virtual:vynn/ssr-handler" } } },
            },
          },
        },
        { isPreview: false, isSsrBuild: false },
      ),
    ).toBeNull();

    const integratedPlugin = serverFunctionsPlugin({}, { integratedSsrApp: true });
    const integratedConfig = integratedPlugin.config as ConfigHook;
    expect(
      integratedConfig.handler(
        { environments: { ssr: { build: {} } } },
        { isPreview: true, isSsrBuild: false },
      ),
    ).toBeNull();

    const standaloneSsrBuildPlugin = serverFunctionsPlugin();
    const standaloneSsrBuildConfig = standaloneSsrBuildPlugin.config as ConfigHook;
    expect(
      standaloneSsrBuildConfig.handler({}, { isPreview: false, isSsrBuild: true }),
    ).toBeNull();

    expect(
      standalonePreviewConfig.handler(
        { build: { outDir: "dist/client" } },
        { isPreview: false, isSsrBuild: false },
      ),
    ).toEqual({ build: { outDir: "dist/client", manifest: true } });

    expect(root).toBeTruthy();
  });
});

describe("server-function virtual modules and transforms", () => {
  it("resolves each virtual module and loads the development API with app middleware", () => {
    const root = createServerFunctionsProject({
      "src/middleware.ts": "export default () => {}",
    });
    const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
    resolveServerFunctionsConfig(plugin, root);

    const resolveId = plugin.resolveId as (id: string) => string | null;
    const load = plugin.load as (id: string) => string | null;

    expect(resolveId("virtual:vynn/server-functions/client-runtime")).toBe(
      RESOLVED_CLIENT_RUNTIME_ID,
    );
    expect(resolveId("virtual:vynn/server-functions/server-runtime")).toBe(
      RESOLVED_SERVER_RUNTIME_ID,
    );
    expect(resolveId("virtual:vynn/server-functions")).toBe(RESOLVED_SERVER_FUNCTIONS_API_ID);
    expect(resolveId("virtual:vynn/server-functions/manifest")).toBe(
      RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID,
    );
    expect(resolveId("other:module")).toBeNull();

    expect(load(RESOLVED_CLIENT_RUNTIME_ID)).toContain('endpoint: "/base/rpc"');
    expect(load(RESOLVED_SERVER_RUNTIME_ID)).toContain('const endpoint = "/base/rpc";');
    expect(load(RESOLVED_SERVER_FUNCTIONS_API_ID)).toContain("createMiddlewareHandler");
    expect(load(RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID)).toBe("export {};" + String.fromCharCode(10));

    const unknown = load("\0not-a-vynn-module");
    expect(unknown).toBeNull();
  });

  it("keeps the API virtual module as a direct runtime re-export without middleware", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const load = plugin.load as (id: string) => string | null;
    const code = load(RESOLVED_SERVER_FUNCTIONS_API_ID);

    expect(code).toContain('export { handleServerFunctionRequest }');
    expect(code).not.toContain("createMiddlewareHandler");
  });

  it("skips disabled, virtual, dependency, non-script, and untouched modules", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const transform = plugin.transform as (
      this: { environment?: { config?: { consumer?: string } } },
      source: string,
      id: string,
    ) => unknown;

    const source = 'export const action = () => { "use server"; return true; };';
    expect(transform.call({}, source, "\0virtual:action.ts")).toBeNull();
    expect(transform.call({}, source, join(root, "node_modules", "action.ts"))).toBeNull();
    expect(transform.call({}, source, join(root, "src", "action.json"))).toBeNull();
    expect(transform.call({}, "export const value = 1;", join(root, "src", "value.ts"))).toBeNull();

    const disabled = serverFunctionsPlugin({ enabled: false });
    resolveServerFunctionsConfig(disabled, root);
    const disabledTransform = disabled.transform as typeof transform;
    expect(disabledTransform.call({}, source, join(root, "src", "action.ts"))).toBeNull();
  });

  it("registers transformed references independently for client and server environments", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const transform = plugin.transform as (
      this: {
        environment: { config: { consumer: "client" | "server" } };
        error(message: string): never;
      },
      source: string,
      id: string,
    ) => { code: string; meta?: { vynnServerFunctions?: unknown[] } } | null;
    const source = `export const action = () => {
      "use server";
      return true;
    };`;
    const moduleId = join(root, "src", "actions.ts");

    const client = transform.call(
      { environment: { config: { consumer: "client" } }, error: (message) => { throw new Error(message); } },
      source,
      moduleId,
    );
    const server = transform.call(
      { environment: { config: { consumer: "server" } }, error: (message) => { throw new Error(message); } },
      source,
      moduleId,
    );

    expect(client?.code).toContain("client-runtime");
    expect(server?.code).toContain("server-runtime");
    expect(plugin.getServerFunctions()).toHaveLength(1);
    expect(plugin.getServerFunctions()[0]).toMatchObject({ moduleId });
    expect(plugin.getServerFunctions()[0].exportName).toMatch(/^__vynn_server_fn_/);
    expect(plugin.getServerFunctions()[0].id).toBeTruthy();
  });

  it("returns an empty manifest in development and imports transformed modules in builds", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const load = plugin.load as (id: string) => string | null;
    expect(load(RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID)).toBe("export {};" + String.fromCharCode(10));

    const transform = plugin.transform as (
      this: { environment: { config: { consumer: string } }; error(message: string): never },
      source: string,
      id: string,
    ) => { code: string } | null;

    transform.call(
      {
        environment: { config: { consumer: "client" } },
        error(message) { throw new Error(message); },
      },
      'export const action = () => { "use server"; return true; };',
      join(root, "src", "actions.ts"),
    );

    const buildPlugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(buildPlugin, root);
    const buildTransform = buildPlugin.transform as typeof transform;
    buildTransform.call(
      {
        environment: { config: { consumer: "client" } },
        error(message) { throw new Error(message); },
      },
      'export const action = () => { "use server"; return true; };',
      join(root, "src", "actions.ts"),
    );
    const configResolved = buildPlugin.configResolved as (config: unknown) => void;
    configResolved.call(buildPlugin, {
      root,
      command: "build",
      base: "/",
      build: { ssr: false, outDir: "dist" },
      environments: {},
    });

    const manifest = (buildPlugin.load as (id: string) => string | null)(
      RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID,
    );
    expect(manifest).toContain('import "' + join(root, "src", "actions.ts").replaceAll("\\", "/") + '";');
  });

  it("writes relative server-function metadata from the client bundle", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const transform = plugin.transform as (
      this: { environment: { config: { consumer: string } }; error(message: string): never },
      source: string,
      id: string,
    ) => unknown;
    transform.call(
      {
        environment: { config: { consumer: "client" } },
        error(message) { throw new Error(message); },
      },
      'export const action = () => { "use server"; return true; };',
      join(root, "src", "actions.ts"),
    );

    const configResolved = plugin.configResolved as (config: unknown) => void;
    configResolved.call(plugin, {
      root,
      command: "build",
      base: "/",
      build: { ssr: false, outDir: "dist" },
      environments: { client: { build: { outDir: "dist/client" } } },
    });

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer: string } } },
      outputOptions: { dir: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: "client" } } },
      { dir: join(root, "dist", "client") },
    );

    const manifest = JSON.parse(
      readFileSync(
        join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE),
        "utf8",
      ),
    ) as { version: number; modules: string[] };

    expect(manifest).toEqual({
      version: 1,
      modules: ["src/actions.ts"],
    });
  });

  it("reports malformed persisted manifests with their original cause", () => {
    const root = createServerFunctionsProject();
    mkdirSync(join(root, "dist", "client", ".vite"), { recursive: true });
    writeFileSync(
      join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE),
      JSON.stringify({ modules: [42] }),
      "utf8",
    );

    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      build: {
        ssr: true,
        outDir: "dist",
        rolldownOptions: { input: { server: "src/server.ts" } },
      },
      environments: { client: { build: { outDir: "dist/client" } } },
    });
    const load = plugin.load as (id: string) => string | null;

    expect(() => load(RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID)).toThrow(
      "Could not read the server-function manifest",
    );
  });
});


describe("server-function SSR entry integration", () => {
  function createSsrEntryPlugin() {
    const root = createServerFunctionsProject();
    const entry = join(root, "src", "entry-server.ts");
    const plugin = serverFunctionsPlugin();
    const configResolved = plugin.configResolved as (config: unknown) => void;

    configResolved.call(plugin, {
      root,
      command: "build",
      base: "/",
      build: {
        ssr: true,
        outDir: "dist/server",
        rolldownOptions: {
          input: {
            app: [entry, { nested: entry }],
          },
        },
      },
      environments: {},
    });

    const transform = plugin.transform as (
      this: { environment: { config: { consumer: string } }; error(message: string): never },
      source: string,
      id: string,
    ) => { code: string; map: null } | { code: string; map: unknown } | null;

    const run = (source: string) =>
      transform.call(
        {
          environment: { config: { consumer: "server" } },
          error(message) {
            throw new Error(message);
          },
        },
        source,
        entry,
      );

    return { plugin, root, entry, run };
  }

  it("adds the generated handler export to a custom SSR entry", () => {
    const { run } = createSsrEntryPlugin();

    const result = run("export function render() {}");

    expect(result?.code).toContain(
      'export { handleServerFunctionRequest } from "virtual:vynn/server-functions";',
    );
    expect(result?.map).toBeNull();
  });

  it("exports an imported handler without creating a second virtual import", () => {
    const { run } = createSsrEntryPlugin();

    const result = run([
      'import { handleServerFunctionRequest } from "virtual:vynn/server-functions";',
      "export function render() {}",
    ].join("\n"));

    expect(result?.code).toContain("export { handleServerFunctionRequest };");
    expect(result?.code).not.toContain(
      'export { handleServerFunctionRequest } from "virtual:vynn/server-functions";',
    );
  });

  it("does not append a duplicate handler export that is already present", () => {
    const { run } = createSsrEntryPlugin();

    const result = run([
      'import { handleServerFunctionRequest } from "virtual:vynn/server-functions";',
      "export { handleServerFunctionRequest };",
    ].join("\n"));

    expect(result).toBeNull();
  });

  it("rejects a custom SSR entry that declares its own handler", () => {
    const { run } = createSsrEntryPlugin();

    expect(() =>
      run("function handleServerFunctionRequest() {}"),
    ).toThrow("Remove that declaration so Vynn can expose its generated handler automatically");
  });

  it("does not inject a handler for a non-entry module or a client transform", () => {
    const { plugin, entry } = createSsrEntryPlugin();
    const transform = plugin.transform as (
      this: { environment: { config: { consumer: string } } },
      source: string,
      id: string,
    ) => unknown;

    expect(
      transform.call(
        { environment: { config: { consumer: "server" } } },
        "export function render() {}",
        join(entry, "..", "page.ts"),
      ),
    ).toBeNull();

    expect(
      transform.call(
        { environment: { config: { consumer: "client" } } },
        "export function render() {}",
        entry,
      ),
    ).toBeNull();
  });
});

describe("server-function bundle metadata hooks", () => {
  it("uses the default client output when Vite does not supply an output directory", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      environments: {
        client: { build: { outDir: "dist/client" } },
      },
    });

    const transform = plugin.transform as (
      this: { environment: { config: { consumer: string } }; error(message: string): never },
      source: string,
      id: string,
    ) => unknown;
    transform.call(
      {
        environment: { config: { consumer: "client" } },
        error(message) {
          throw new Error(message);
        },
      },
      'export const action = () => { "use server"; return true; };',
      join(root, "src", "actions.ts"),
    );

    const configResolved = plugin.configResolved as (config: unknown) => void;
    configResolved.call(plugin, {
      root,
      command: "build",
      base: "/",
      build: { ssr: false, outDir: "dist" },
      environments: { client: { build: { outDir: "dist/client" } } },
    });

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer?: string } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: undefined } } },
      {},
    );

    const manifestPath = join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE);
    expect(JSON.parse(readFileSync(manifestPath, "utf8"))).toEqual({
      version: 1,
      modules: ["src/actions.ts"],
    });
  });

  it("removes integrated SSR build metadata after the server bundle is written", async () => {
    const root = createServerFunctionsProject();
    const manifestPath = join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE);
    mkdirSync(join(manifestPath, ".."), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ version: 1, modules: [] }), "utf8");

    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);
    const configResolved = plugin.configResolved as (config: unknown) => void;
    configResolved.call(plugin, {
      root,
      command: "build",
      base: "/",
      build: { ssr: true, outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } },
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: {
          build: {
            outDir: "dist/server",
            rolldownOptions: { input: { index: "virtual:vynn/ssr-handler" } },
          },
        },
      },
    });

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer: string } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: "server" } } },
      {},
    );

    expect(existsSync(manifestPath)).toBe(false);
  });

  it("leaves metadata in place for a standalone SSR server bundle", async () => {
    const root = createServerFunctionsProject();
    const manifestPath = join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE);
    mkdirSync(join(manifestPath, ".."), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ version: 1, modules: [] }), "utf8");

    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);
    const configResolved = plugin.configResolved as (config: unknown) => void;
    configResolved.call(plugin, {
      root,
      command: "build",
      base: "/",
      build: { ssr: true, outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } },
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: { build: { outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } } },
      },
    });

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer: string } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: "server" } } },
      {},
    );

    expect(existsSync(manifestPath)).toBe(true);
  });

  it("ignores an SSR sub-build without a client environment consumer", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      build: { ssr: true, outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } },
      environments: { client: { build: { outDir: "dist/client" } } },
    });

    const writeBundle = plugin.writeBundle as (
      this: { environment: { config: { consumer?: string } } },
      outputOptions: { dir?: string },
    ) => Promise<void>;

    await writeBundle.call(
      { environment: { config: { consumer: undefined } } },
      { dir: join(root, "dist", "client") },
    );

    expect(existsSync(join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE))).toBe(false);
  });

  it("wraps malformed JSON with the manifest path and original parse error", () => {
    const root = createServerFunctionsProject();
    const manifestPath = join(root, "dist", "client", SERVER_FUNCTIONS_MANIFEST_FILE);
    mkdirSync(join(manifestPath, ".."), { recursive: true });
    writeFileSync(manifestPath, "{", "utf8");

    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      build: { ssr: true, outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } },
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: { build: { outDir: "dist/server", rolldownOptions: { input: "src/server.ts" } } },
      },
    });

    const load = plugin.load as (id: string) => string | null;
    let thrownError: unknown;

    try {
      load(RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID);
    } catch (error) {
      thrownError = error;
    }

    expect(thrownError).toBeInstanceOf(Error);
    expect((thrownError as Error).message).toContain(
      "Could not read the server-function manifest",
    );
    expect((thrownError as Error & { cause?: unknown }).cause).toBeInstanceOf(SyntaxError);
  });
});

describe("server-function Vite lifecycle hooks", () => {
  it("registers dev middleware for standalone apps and runnable integrated SSR apps", () => {
    const root = createServerFunctionsProject();
    const standalone = serverFunctionsPlugin();
    resolveServerFunctionsConfig(standalone, root);

    const standaloneUse = vi.fn();
    const standaloneServer = {
      environments: { ssr: {} },
      middlewares: { use: standaloneUse },
      watcher: { on: vi.fn() },
    };
    const configureStandalone = standalone.configureServer as (server: unknown) => void;
    configureStandalone.call(standalone, standaloneServer);

    expect(standaloneUse).toHaveBeenCalledOnce();

    const integrated = serverFunctionsPlugin();
    resolveServerFunctionsConfig(integrated, root, {
      environments: {
        ssr: {
          build: {
            rolldownOptions: { input: { index: "virtual:vynn/ssr-handler" } },
          },
        },
      },
    });

    const nonRunnableUse = vi.fn();
    const configureIntegrated = integrated.configureServer as (server: unknown) => void;
    configureIntegrated.call(integrated, {
      environments: { ssr: {} },
      middlewares: { use: nonRunnableUse },
    });

    expect(nonRunnableUse).not.toHaveBeenCalled();

    const runnableUse = vi.fn();
    configureIntegrated.call(integrated, {
      environments: { ssr: { runner: {} } },
      middlewares: { use: runnableUse },
      watcher: { on: vi.fn() },
    });

    expect(runnableUse).toHaveBeenCalledOnce();
  });

  it("leaves preview dispatch to the integrated Vynn SSR app", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      environments: {
        ssr: {
          build: {
            rolldownOptions: { input: { index: "virtual:vynn/ssr-handler" } },
          },
        },
      },
    });

    const use = vi.fn();
    const hook = plugin.configurePreviewServer as (server: unknown) => unknown;
    expect(
      hook.call(plugin, {
        middlewares: { use },
      }),
    ).toBeUndefined();
    expect(use).not.toHaveBeenCalled();
  });

  it("does not forward preview errors after the client disconnects", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
    resolveServerFunctionsConfig(plugin, root, {
      base: "/",
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: { build: { outDir: "dist/server" } },
      },
    });

    type PreviewMiddleware = (
      request: IncomingMessage,
      response: ServerResponse,
      next: (error?: Error) => void,
    ) => void;

    let middleware: PreviewMiddleware | undefined;
    const hook = plugin.configurePreviewServer as (
      server: unknown,
    ) => (() => void) | undefined;
    hook.call(plugin, {
      config: { preview: { headers: {} } },
      middlewares: {
        use(callback: PreviewMiddleware) {
          middleware = callback;
        },
      },
    })?.();

    const request = {
      url: "/rpc",
      method: "POST",
      headers: { host: "app.test" },
      socket: { encrypted: false },
    } as unknown as IncomingMessage;
    const response = {
      headersSent: false,
      destroyed: false,
      writableEnded: false,
      destroy: vi.fn(),
    };
    const next = vi.fn();

    middleware?.(request, response as unknown as ServerResponse, next);
    response.destroyed = true;
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(next).not.toHaveBeenCalled();
  });

  it("restores the configured base for standalone RPC preview requests", async () => {
    const root = createServerFunctionsProject();
    const serverOutput = join(root, "dist", "server");
    mkdirSync(serverOutput, { recursive: true });
    writeFileSync(join(serverOutput, "package.json"), JSON.stringify({ type: "module" }), "utf8");
    writeFileSync(
      join(serverOutput, "server.js"),
      `export let requestedUrl = "";
      export async function handleServerFunctionRequest(request) {
        requestedUrl = request.url;
        return null;
      }`,
      "utf8",
    );

    const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
    resolveServerFunctionsConfig(plugin, root, {
      base: "/base/",
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: { build: { outDir: "dist/server" } },
      },
    });

    type PreviewMiddleware = (
      request: IncomingMessage,
      response: ServerResponse,
      next: (error?: Error) => void,
    ) => void;
    let middleware: PreviewMiddleware | undefined;
    const hook = plugin.configurePreviewServer as (server: unknown) => (() => void) | undefined;
    hook.call(plugin, {
      config: { preview: { headers: {} } },
      middlewares: {
        use(callback: PreviewMiddleware) {
          middleware = callback;
        },
      },
    })?.();

    const request = Object.assign(Readable.from([]), {
      // Vite's preview base middleware strips /base/ before post-hooks.
      url: "/rpc",
      method: "POST",
      headers: { host: "app.test" },
      socket: { encrypted: false },
    }) as unknown as IncomingMessage;
    const response = { destroyed: false, writableEnded: false } as ServerResponse;
    let nextError: Error | undefined;
    await new Promise<void>((resolve) => {
      middleware?.(request, response, (error) => {
        nextError = error;
        resolve();
      });
    });

    expect(nextError).toBeUndefined();
    const handler = await import(pathToFileURL(join(serverOutput, "server.js")).href) as {
      requestedUrl: string;
    };
    expect(new URL(handler.requestedUrl).pathname).toBe("/base/rpc");
  });

  it("passes unrelated preview requests through and reports a missing standalone bundle", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
    const configHook = plugin.config as {
      handler(
        config: {
          build?: { outDir?: string };
          environments?: { ssr?: { build?: { outDir?: string } } };
        },
        env: { isPreview: boolean; isSsrBuild: boolean },
      ): unknown;
    };
    expect(
      configHook.handler(
        {
          build: { outDir: "dist" },
          environments: { ssr: { build: { outDir: "dist/server" } } },
        },
        { isPreview: true, isSsrBuild: false },
      ),
    ).toEqual({
      build: { outDir: join(process.cwd(), "dist", "client"), manifest: true },
    });

    resolveServerFunctionsConfig(plugin, root, {
      environments: {
        client: { build: { outDir: "dist/client" } },
        ssr: { build: { outDir: "dist/server" } },
      },
    });

    type PreviewMiddleware = (
      request: IncomingMessage,
      response: ServerResponse,
      next: (error?: Error) => void,
    ) => void;

    let middleware: PreviewMiddleware | undefined;
    const use = (callback: PreviewMiddleware) => {
      middleware = callback;
    };
    const hook = plugin.configurePreviewServer as (server: unknown) => (() => void) | undefined;
    hook.call(plugin, {
      config: { preview: { headers: {} } },
      middlewares: { use },
    })?.();

    expect(middleware).toBeTypeOf("function");

    const createRequest = (url: string) =>
      ({
        url,
        method: "POST",
        headers: { host: "app.test" },
        socket: { encrypted: false },
      }) as unknown as IncomingMessage;

    const response = {
      headersSent: false,
      destroyed: false,
      writableEnded: false,
      destroy: vi.fn(),
    } as unknown as ServerResponse;

    let passedThrough = false;
    middleware?.(createRequest("/other"), response, () => {
      passedThrough = true;
    });
    expect(passedThrough).toBe(true);

    let nextError: Error | undefined;
    // Vite preview strips the public base before its post-hook middleware.
    const receivedError = new Promise<void>((resolve) => {
      middleware?.(createRequest("/rpc"), response, (error) => {
        nextError = error;
        resolve();
      });
    });
    await receivedError;
    expect(nextError?.message).toContain("standalone server-functions bundle was not found");
    expect(response.destroy).not.toHaveBeenCalled();
  });
});


describe("standalone server-function preview middleware", () => {
  it("passes non-endpoint requests through without loading the server bundle", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
    resolveServerFunctionsConfig(plugin, root);

    type PreviewMiddleware = (
      request: IncomingMessage,
      response: ServerResponse,
      next: (error?: Error) => void,
    ) => void;
    let middleware: PreviewMiddleware | undefined;
    const configurePreviewServer = plugin.configurePreviewServer as (
      server: {
        middlewares: { use(callback: PreviewMiddleware): void };
      },
    ) => (() => void) | undefined;

    const postHook = configurePreviewServer.call(plugin, {
      middlewares: {
        use(callback) {
          middleware = callback;
        },
      },
    });
    expect(postHook).toBeTypeOf("function");
    postHook?.();

    const next = vi.fn();
    middleware?.(
      {
        url: "/not-rpc",
        method: "POST",
        headers: { host: "app.test" },
      } as unknown as IncomingMessage,
      {} as ServerResponse,
      next,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });
});


describe("additional server-function plugin coverage", () => {
  it("loads and normalizes a valid persisted server-function manifest", () => {
    const root = createServerFunctionsProject();
    const clientOutput = join(root, "dist", "client");
    mkdirSync(join(clientOutput, ".vite"), { recursive: true });
    writeFileSync(
      join(clientOutput, SERVER_FUNCTIONS_MANIFEST_FILE),
      JSON.stringify({
        version: 1,
        modules: ["src/actions.ts", "src/actions.ts", "src/users.ts"],
      }),
      "utf8",
    );

    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      build: { ssr: false, outDir: "dist/client" },
    });

    const load = plugin.load as (id: string) => string | null;
    const manifest = load(RESOLVED_SERVER_FUNCTIONS_MANIFEST_ID);

    expect(manifest).toContain(
      `import "${join(root, "src", "actions.ts").replaceAll("\\\\", "/")}";`,
    );
    expect(manifest).toContain(
      `import "${join(root, "src", "users.ts").replaceAll("\\\\", "/")}";`,
    );
    expect(manifest?.match(/import /g)).toHaveLength(2);
  });

  it("recognizes an SSR handler nested in an array-valued Vite input", () => {
    const plugin = serverFunctionsPlugin();
    const config = plugin.config as {
      handler(config: unknown, env: { isPreview: boolean; isSsrBuild: boolean }): unknown;
    };

    const result = config.handler(
      {
        build: { outDir: "dist" },
        environments: {
          ssr: {
            build: {
              rolldownOptions: {
                input: ["src/entry.ts", ["virtual:vynn/ssr-handler"]],
              },
            },
          },
        },
      },
      { isPreview: true, isSsrBuild: false },
    );

    expect(result).toBeNull();
  });

  it("registers string and nested SSR build entries while ignoring virtual IDs", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, {
      build: {
        ssr: true,
        outDir: "dist",
        rolldownOptions: {
          input: {
            main: [join(root, "src", "entry.ts"), ["virtual:generated", "\\0virtual:runtime"]],
          },
        },
      },
    });

    const transform = plugin.transform as (
      this: {
        environment: { config: { consumer: "server" } };
        error(message: string): never;
      },
      source: string,
      id: string,
    ) => { code: string } | null;

    const result = transform.call(
      {
        environment: { config: { consumer: "server" } },
        error(message) {
          throw new Error(message);
        },
      },
      "export const render = () => true;",
      join(root, "src", "entry.ts"),
    );

    expect(result?.code).toContain("export { handleServerFunctionRequest }");
  });


  it("registers string-valued SSR build entries for automatic handler exports", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    const entry = join(root, "src", "server-entry.ts");
    resolveServerFunctionsConfig(plugin, root, {
      build: { ssr: entry, outDir: "dist" },
    });

    const transform = plugin.transform as (
      this: {
        environment: { config: { consumer: "server" } };
        error(message: string): never;
      },
      source: string,
      id: string,
    ) => { code: string } | null;

    const result = transform.call(
      {
        environment: { config: { consumer: "server" } },
        error(message) {
          throw new Error(message);
        },
      },
      "export const render = () => true;",
      entry,
    );

    expect(result?.code).toContain("export { handleServerFunctionRequest }");
  });

  it("forwards server-function transform failures to Vite's error handler", () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root);

    const transform = plugin.transform as (
      this: {
        environment: { config: { consumer: "client" } };
        error(message: string): never;
      },
      source: string,
      id: string,
    ) => { code: string } | null;

    expect(() =>
      transform.call(
        {
          environment: { config: { consumer: "client" } },
          error(message) {
            throw new Error(message);
          },
        },
        'export const action = () => { "use server"; const = ; };',
        join(root, "src", "broken.ts"),
      ),
    ).toThrow();
  });

  it("skips standalone server bundle generation outside a production build", async () => {
    const root = createServerFunctionsProject();
    const plugin = serverFunctionsPlugin();
    resolveServerFunctionsConfig(plugin, root, { command: "serve" });

    const closeBundle = plugin.closeBundle as () => Promise<void>;
    await closeBundle.call(plugin);
  });
});
