import type { ViteDevServer } from "vite";

import { describe, expect, it, vi } from "vitest";

import {
  createVynnSsrCssPlugin,
  getVynnSsrCssLinks,
  VYNN_SSR_CSS_URL,
} from "../../src/plugins/ssr-css.ts";

type TestModule = {
  id: string | null;
  url: string;
  file: string | null;
  importedModules: Set<TestModule>;
  code: string;
};

type MiddlewareRequest = { url?: string };
type MiddlewareResponse = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};
type Middleware = (
  request: MiddlewareRequest,
  response: MiddlewareResponse,
  next: (error?: Error) => void,
) => void;

function createModule(
  id: string,
  url: string,
  imports: TestModule[] = [],
  staticImports: TestModule[] = imports,
): TestModule {
  const staticSet = new Set(staticImports);
  const staticImportsCode = staticImports.map(
    (module) => "import " + JSON.stringify(module.url) + ";",
  );
  const dynamicImportsCode = imports
    .filter((module) => !staticSet.has(module))
    .map((module) => "void import(" + JSON.stringify(module.url) + ");");

  return {
    id,
    url,
    file: id,
    importedModules: new Set(imports),
    code: [...staticImportsCode, ...dynamicImportsCode].join("\n"),
  };
}

function createServer(modules: Map<string, TestModule>) {
  let middleware: Middleware | undefined;
  const environment = {
    transformRequest: vi.fn(async (url: string) => {
      const module = modules.get(url);
      return module ? { code: module.code } : null;
    }),
    moduleGraph: {
      getModuleByUrl: vi.fn(async (url: string) => modules.get(url)),
      getModuleById: vi.fn((id: string) =>
        [...modules.values()].find((module) => module.id === id),
      ),
    },
  };

  const server = {
    environments: { client: environment },
    middlewares: {
      use(callback: Middleware) {
        middleware = callback;
      },
    },
  } as unknown as ViteDevServer;

  return {
    server,
    environment,
    getMiddleware: () => middleware,
  };
}

function configureServe(plugin: ReturnType<typeof createVynnSsrCssPlugin>["plugin"], base = "/") {
  const configResolved = plugin.configResolved as (config: {
    base: string;
    command: "serve";
  }) => void;
  configResolved.call(plugin, { base, command: "serve" });
}

function moduleMap(modules: TestModule[]): Map<string, TestModule> {
  return new Map(modules.map((module) => [module.url, module]));
}

describe("Vynn SSR CSS collector", () => {
  it("has no links for a server that has not registered the collector", async () => {
    await expect(getVynnSsrCssLinks({} as ViteDevServer)).resolves.toEqual([]);
  });

  it("disables CSS splitting for production builds", () => {
    const { plugin } = createVynnSsrCssPlugin();
    const config = plugin.config as (
      config: Record<string, unknown>,
      env: { command: "serve" | "build" },
    ) => Record<string, unknown> | undefined;

    expect(config.call(plugin, {}, { command: "build" })).toEqual({
      build: { cssCodeSplit: false },
    });
    expect(config.call(plugin, {}, { command: "serve" })).toBeUndefined();
  });

  it("follows static script imports, excludes noisy files, and treats CSS imports as terminal", async () => {
    const nestedCss = createModule("/project/src/theme.css", "/src/theme.css?direct");
    const appCss = createModule(
      "/project/src/app.css",
      "/src/app.css?direct",
      [nestedCss],
    );
    const extraCss = createModule("/project/src/extra.scss", "/src/extra.scss?direct");
    const daisyUiCss = createModule(
      "/project/node_modules/daisyui/daisyui.css",
      "/node_modules/daisyui/daisyui.css?direct",
    );
    const coverageCss = createModule(
      "/project/node_modules/vite-plugin-vynn/coverage/base.css",
      "/node_modules/vite-plugin-vynn/coverage/base.css?direct",
    );
    const fixtureCss = createModule(
      "/project/node_modules/vite-plugin-vynn/tests/fixtures/production-ssr-app/src/app.css",
      "/node_modules/vite-plugin-vynn/tests/fixtures/production-ssr-app/src/app.css?direct",
    );
    const jsdomCss = createModule(
      "/project/node_modules/jsdom/lib/jsdom/browser/default-stylesheet.css",
      "/node_modules/jsdom/lib/jsdom/browser/default-stylesheet.css?direct",
    );
    const globPage = createModule("/project/src/pages/**/page.tsx", "/src/pages/**/page.tsx");
    const optimized = createModule(
      "/project/node_modules/.vite/deps/react.js",
      "/node_modules/.vite/deps/react.js",
    );
    const serverEntry = createModule(
      "/project/src/entry-server.ts",
      "/src/entry-server.ts",
    );
    const helper = createModule(
      "/project/src/helper.ts",
      "/src/helper.ts",
      [extraCss, daisyUiCss, coverageCss, fixtureCss, jsdomCss],
    );
    const entry = createModule(
      "/project/src/main.ts",
      "/src/main.ts",
      [appCss, helper, globPage, optimized, serverEntry],
      [appCss, helper, optimized, serverEntry],
    );

    const collector = createVynnSsrCssPlugin();
    const { server, environment } = createServer(
      moduleMap([
        entry,
        appCss,
        nestedCss,
        helper,
        extraCss,
        daisyUiCss,
        coverageCss,
        fixtureCss,
        jsdomCss,
        globPage,
        optimized,
        serverEntry,
      ]),
    );
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await expect(collector.getCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
      { url: "/src/extra.scss", id: "/project/src/extra.scss" },
      {
        url: "/node_modules/daisyui/daisyui.css",
        id: "/project/node_modules/daisyui/daisyui.css",
      },
    ]);

    // The CSS files imported by app.css are left to Vite's CSS transform.
    // Dynamic/glob pages and server/test/coverage assets are never traversed.
    expect(environment.transformRequest).not.toHaveBeenCalledWith("/src/pages/**/page.tsx");
    expect(environment.transformRequest).not.toHaveBeenCalledWith(
      "/node_modules/vite-plugin-vynn/coverage/base.css",
    );

    const callCount = environment.transformRequest.mock.calls.length;
    await collector.getCssLinks(server);
    expect(environment.transformRequest).toHaveBeenCalledTimes(callCount);
  });

  it("includes CSS from the active SSR route without collecting inactive lazy routes", async () => {
    const globalCss = createModule("/project/src/app.css", "/src/app.css?direct");
    const routeCss = createModule("/project/src/pages/home.css", "/src/pages/home.css?direct");
    const sharedCss = createModule("/project/src/components/shared.css", "/src/components/shared.css?direct");
    const inactiveCss = createModule("/project/src/pages/blog.css", "/src/pages/blog.css?direct");
    const sharedComponent = createModule(
      "/project/src/components/shared.tsx",
      "/src/components/shared.tsx",
      [sharedCss],
    );
    const homePage = createModule(
      "/project/src/pages/home/page.tsx",
      "/src/pages/home/page.tsx",
      [routeCss, sharedComponent],
    );
    const blogPage = createModule(
      "/project/src/pages/blog/page.tsx",
      "/src/pages/blog/page.tsx",
      [inactiveCss],
    );
    const glob = createModule("/project/src/pages/**/page.tsx", "/src/pages/**/page.tsx");
    const app = createModule(
      "/project/src/App.tsx",
      "/src/App.tsx",
      [globalCss, glob],
      [globalCss],
    );
    const entry = createModule(
      "/project/src/main.ts",
      "/src/main.ts",
      [app],
    );

    const collector = createVynnSsrCssPlugin();
    const { server } = createServer(
      moduleMap([
        entry,
        app,
        globalCss,
        glob,
        homePage,
        routeCss,
        sharedComponent,
        sharedCss,
        blogPage,
        inactiveCss,
      ]),
    );
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await expect(
      collector.getCssLinks(server, new Set(["src/pages/home/page.tsx"])),
    ).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
      { url: "/src/pages/home.css", id: "/project/src/pages/home.css" },
      { url: "/src/components/shared.css", id: "/project/src/components/shared.css" },
    ]);

    await expect(
      collector.getCssLinks(server, new Set(["src/pages/blog/page.tsx"])),
    ).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
      { url: "/src/pages/blog.css", id: "/project/src/pages/blog.css" },
    ]);
  });

  it("reuses global CSS while resolving different active routes", async () => {
    const globalCss = createModule("/project/src/app.css", "/src/app.css?direct");
    const firstCss = createModule("/project/src/pages/first.css", "/src/pages/first.css?direct");
    const secondCss = createModule("/project/src/pages/second.css", "/src/pages/second.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [globalCss]);
    const firstRoute = createModule(
      "/project/src/pages/first/page.tsx",
      "/src/pages/first/page.tsx",
      [firstCss],
    );
    const secondRoute = createModule(
      "/project/src/pages/second/page.tsx",
      "/src/pages/second/page.tsx",
      [secondCss],
    );
    const { server, environment } = createServer(
      moduleMap([entry, globalCss, firstRoute, firstCss, secondRoute, secondCss]),
    );
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await collector.getCssLinks(server, new Set(["src/pages/first/page.tsx"]));
    await collector.getCssLinks(server, new Set(["src/pages/second/page.tsx"]));

    const transformedUrls = environment.transformRequest.mock.calls.map(([url]) => url);
    expect(transformedUrls.filter((url) => url === "/src/main.ts")).toHaveLength(1);
    expect(transformedUrls.filter((url) => url === "/src/pages/first/page.tsx")).toHaveLength(1);
    expect(transformedUrls.filter((url) => url === "/src/pages/second/page.tsx")).toHaveLength(1);
  });

  it("deduplicates stylesheet aliases by resolved filesystem identity", async () => {
    const first = createModule("/project/src/app.css", "/src/app.css?direct");
    const alias = createModule("/project/src/app.css", "/src/app.css?import");
    const entry = createModule(
      "/project/src/main.ts",
      "/src/main.ts",
      [first, alias],
    );
    const collector = createVynnSsrCssPlugin();
    const { server } = createServer(moduleMap([entry, first, alias]));
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await expect(collector.getCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
    ]);
  });

  it("normalizes entry URLs against the configured base and ignores duplicate entries", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule(
      "/project/src/main.ts",
      "/src/main.ts?from=html",
      [css],
    );
    const { server } = createServer(moduleMap([entry, css]));
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin, "/base/");

    collector.registerEntryUrl("/base/src/main.ts?from=html");
    collector.registerEntryUrl("/base/src/main.ts?from=html");

    await expect(collector.getCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
    ]);
  });

  it("invalidates all request-scoped caches after a stylesheet graph update", async () => {
    const globalCss = createModule("/project/src/app.css", "/src/app.css?direct");
    const routeCss = createModule("/project/src/route.css", "/src/route.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [globalCss]);
    const route = createModule("/project/src/route.tsx", "/src/route.tsx", [routeCss]);
    const { server, environment } = createServer(moduleMap([entry, globalCss, route, routeCss]));
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await collector.getCssLinks(server, new Set(["src/route.tsx"]));
    const initialCalls = environment.transformRequest.mock.calls.length;

    const hotUpdate = collector.plugin.hotUpdate as () => void;
    hotUpdate();

    await collector.getCssLinks(server, new Set(["src/route.tsx"]));
    expect(environment.transformRequest.mock.calls.length).toBeGreaterThan(initialCalls);
  });

  it("serves global styles at the base-prefixed CSS endpoint", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server, getMiddleware } = createServer(moduleMap([entry, css]));
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin, "/base/");
    collector.registerEntryUrl("/src/main.ts");

    const configureServer = collector.plugin.configureServer as (server: ViteDevServer) => void;
    configureServer.call(collector.plugin, server);

    const middleware = getMiddleware();
    expect(middleware).toBeTypeOf("function");

    const next = vi.fn();
    middleware?.(
      { url: "/not-the-css-endpoint" },
      { statusCode: 0, setHeader: vi.fn(), end: vi.fn() },
      next,
    );
    expect(next).toHaveBeenCalledOnce();

    const response = {
      statusCode: 0,
      headers: new Map<string, string>(),
      body: "",
      setHeader(name: string, value: string) {
        this.headers.set(name, value);
      },
      end(body = "") {
        this.body = body;
      },
    };
    const finished = new Promise<void>((resolve) => {
      const end = response.end.bind(response);
      response.end = (body = "") => {
        end(body);
        resolve();
      };
    });

    middleware?.(
      { url: "/base" + VYNN_SSR_CSS_URL },
      response,
      (error) => {
        if (error) throw error;
      },
    );
    await finished;

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(response.body).toBe('@import url("/base/src/app.css?direct");');
    await expect(getVynnSsrCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
    ]);
  });

  it("injects collected development links into the Vite document head", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server } = createServer(moduleMap([entry, css]));
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    const configureServer = collector.plugin.configureServer as (server: ViteDevServer) => void;
    configureServer.call(collector.plugin, server);

    const hook = collector.plugin.transformIndexHtml as {
      handler(html: string): Promise<
        Array<{ tag: string; injectTo: string; attrs: Record<string, string> }> | undefined
      >;
    };

    const links = await hook.handler('<script type="module" src="/src/main.ts"></script>');

    expect(links).toEqual([
      {
        tag: "link",
        injectTo: "head",
        attrs: {
          rel: "stylesheet",
          href: "/src/app.css?direct",
          "data-vite-dev-id": "/project/src/app.css",
        },
      },
    ]);
  });

  it("warns and continues when an entry cannot be transformed or found", async () => {
    const { server, environment } = createServer(new Map());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    environment.transformRequest.mockRejectedValueOnce(new Error("transform failed"));

    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/failing.ts");
    collector.registerEntryUrl("/src/missing.ts");
    collector.registerEntryUrl("/assets/logo.svg");

    await expect(collector.getCssLinks(server)).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
