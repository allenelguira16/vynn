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
): TestModule {
  return {
    id,
    url,
    file: id,
    importedModules: new Set(imports),
  };
}

function createServer(modules: Map<string, TestModule>) {
  let middleware: Middleware | undefined;
  const environment = {
    transformRequest: vi.fn(async () => undefined),
    moduleGraph: {
      getModuleByUrl: vi.fn(async (url: string) => modules.get(url)),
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

describe("Vynn SSR CSS collector", () => {
  it("has no links for a server that has not registered the collector", async () => {
    const server = {} as ViteDevServer;

    await expect(getVynnSsrCssLinks(server)).resolves.toEqual([]);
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

  it("walks script and stylesheet dependencies while skipping non-browser modules", async () => {
    const appCss = createModule("/project/src/app.css", "/src/app.css?direct");
    const nestedCss = createModule("/project/src/theme.css", "/src/theme.css?direct");
    const extraCss = createModule("/project/src/extra.scss", "/src/extra.scss?direct");
    const helper = createModule("/project/src/helper.ts", "/src/helper.ts", [extraCss, appCss]);
    const glob = createModule("/project/src/**/page.tsx", "/src/**/page.tsx");
    const optimized = createModule(
      "/project/node_modules/.vite/deps/react.js",
      "/node_modules/.vite/deps/react.js",
    );
    const serverEntry = createModule(
      "/project/src/entry-server.ts",
      "/src/entry-server.ts",
      [nestedCss],
    );
    const image = createModule("/project/src/logo.svg", "/src/logo.svg");
    const inlineCss = createModule(
      "/project/src/inline.css?inline",
      "/src/inline.css?inline",
    );
    const rawCss = createModule("/project/src/raw.css?raw", "/src/raw.css?raw");
    const urlCss = createModule("/project/src/url.css?url", "/src/url.css?url");
    const sourceScan = createModule("/project/src/tailwind.ts", "/src/tailwind.ts");
    appCss.importedModules.add(nestedCss);
    appCss.importedModules.add(sourceScan);

    const entry = createModule("/project/src/main.ts", "/src/main.ts", [
      appCss,
      helper,
      glob,
      optimized,
      serverEntry,
      image,
      inlineCss,
      rawCss,
      urlCss,
    ]);
    const modules = new Map([[entry.url, entry]]);
    for (const module of [
      appCss,
      nestedCss,
      extraCss,
      helper,
      glob,
      optimized,
      serverEntry,
      image,
      inlineCss,
      rawCss,
      urlCss,
      sourceScan,
    ]) {
      modules.set(module.url, module);
    }

    const collector = createVynnSsrCssPlugin();
    const { server, environment } = createServer(modules);
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await expect(collector.getCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
      { url: "/src/theme.css", id: "/project/src/theme.css" },
      { url: "/src/extra.scss", id: "/project/src/extra.scss" },
    ]);

    expect(environment.transformRequest).toHaveBeenCalledTimes(6);
    await collector.getCssLinks(server);
    expect(environment.transformRequest).toHaveBeenCalledTimes(6);
  });

  it("normalizes entry URLs against the configured base and ignores duplicate entries", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts?from=html", [css]);
    const { server, environment } = createServer(
      new Map([
        [entry.url, entry],
        [css.url, css],
      ]),
    );
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin, "/base/");

    collector.registerEntryUrl("/base/src/main.ts?from=html");
    collector.registerEntryUrl("/base/src/main.ts?from=html");

    await expect(collector.getCssLinks(server)).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
    ]);
    expect(environment.transformRequest).toHaveBeenCalledTimes(3);
  });

  it("invalidates cached links after a stylesheet graph update", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server, environment } = createServer(
      new Map([
        [entry.url, entry],
        [css.url, css],
      ]),
    );
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    await collector.getCssLinks(server);
    expect(environment.transformRequest).toHaveBeenCalledTimes(3);

    const hotUpdate = collector.plugin.hotUpdate as () => void;
    hotUpdate();

    await collector.getCssLinks(server);
    expect(environment.transformRequest).toHaveBeenCalledTimes(6);
  });

  it("serves the collected styles at the base-prefixed CSS endpoint", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server, getMiddleware } = createServer(
      new Map([
        [entry.url, entry],
        [css.url, css],
      ]),
    );
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin, "/base/");
    collector.registerEntryUrl("/src/main.ts");

    const configureServer = collector.plugin.configureServer as (
      server: ViteDevServer,
    ) => void;
    configureServer.call(collector.plugin, server);

    const middleware = getMiddleware();
    expect(middleware).toBeTypeOf("function");

    const next = vi.fn();
    middleware?.(
      { url: "/not-the-css-endpoint" },
      {
        statusCode: 0,
        setHeader: vi.fn(),
        end: vi.fn(),
      },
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
      { url: `/base${VYNN_SSR_CSS_URL}` },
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

  it("injects development stylesheet links for local script entries only", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server } = createServer(
      new Map([
        [entry.url, entry],
        [css.url, css],
      ]),
    );
    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin, "/base/");

    const configureServer = collector.plugin.configureServer as (
      server: ViteDevServer,
    ) => void;
    configureServer.call(collector.plugin, server);

    const hook = collector.plugin.transformIndexHtml as {
      handler(html: string): Promise<
        Array<{ tag: string; injectTo: string; attrs: Record<string, string> }> | undefined
      >;
    };

    const links = await hook.handler(
      [
        '<script type="module" src="/base/src/main.ts"></script>',
        '<script src="https://cdn.example.com/remote.js"></script>',
        '<script src="//cdn.example.com/remote.js"></script>',
        '<script src="data:text/javascript,alert(1)"></script>',
        '<script src="blob:module"></script>',
        '<script src=""></script>',
      ].join(""),
    );

    expect(links).toEqual([
      {
        tag: "link",
        injectTo: "head",
        attrs: {
          rel: "stylesheet",
          href: "/base/src/app.css?direct",
          "data-vite-dev-id": "/project/src/app.css",
        },
      },
    ]);
  });

  it("does not inject development links during a production build", async () => {
    const { plugin } = createVynnSsrCssPlugin();
    const configResolved = plugin.configResolved as (config: {
      base: string;
      command: "build";
    }) => void;
    configResolved.call(plugin, { base: "/", command: "build" });

    const hook = plugin.transformIndexHtml as {
      handler(html: string): Promise<unknown>;
    };

    await expect(hook.handler('<script src="/src/main.ts"></script>')).resolves.toBeUndefined();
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
  it("shares an in-flight CSS collection between concurrent reads", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const { server, environment } = createServer(new Map([
      [entry.url, entry],
      [css.url, css],
    ]));
    let releaseTransform!: () => void;
    environment.transformRequest.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        releaseTransform = resolve;
      }),
    );

    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl("/src/main.ts");

    const first = collector.getCssLinks(server);
    const second = collector.getCssLinks(server);
    expect(second).toBe(first);

    releaseTransform();
    await expect(first).resolves.toEqual([
      { url: "/src/app.css", id: "/project/src/app.css" },
    ]);
  });

  it("warns for ordinary dependency failures but ignores outdated optimized dependency errors", async () => {
    const ordinaryFailure = new Error("dependency transform failed");
    const outdatedFailure = Object.assign(
      new Error("dependency is being re-optimized"),
      { code: "ERR_OUTDATED_OPTIMIZED_DEP" },
    );
    const ordinary = createModule("/project/src/ordinary.ts", "/src/ordinary.ts");
    const outdated = createModule("/project/src/outdated.ts", "/src/outdated.ts");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [ordinary, outdated]);
    const { server, environment } = createServer(new Map([
      [entry.url, entry],
      [ordinary.url, ordinary],
      [outdated.url, outdated],
    ]));
    environment.transformRequest.mockImplementation(async (url) => {
      if (url === ordinary.url) throw ordinaryFailure;
      if (url === outdated.url) throw outdatedFailure;
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const collector = createVynnSsrCssPlugin();
    configureServe(collector.plugin);
    collector.registerEntryUrl(entry.url);

    await expect(collector.getCssLinks(server)).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      "[vynn:ssr-css] Could not process module: /src/ordinary.ts",
      ordinaryFailure,
    );
  });

  it("joins stylesheet URLs against relative and absolute bases", async () => {
    const css = createModule("/project/src/app.css", "/src/app.css?direct");
    const entry = createModule("/project/src/main.ts", "/src/main.ts", [css]);
    const modules = new Map([
      [entry.url, entry],
      [css.url, css],
    ]);

    const relativeCollector = createVynnSsrCssPlugin();
    configureServe(relativeCollector.plugin, "./");
    const relativeServer = createServer(modules);
    const configureRelativeServer = relativeCollector.plugin.configureServer as (
      server: ViteDevServer,
    ) => void;
    configureRelativeServer.call(relativeCollector.plugin, relativeServer.server);
    relativeCollector.registerEntryUrl("/src/main.ts");
    const relativeHook = relativeCollector.plugin.transformIndexHtml as {
      handler(html: string): Promise<Array<{ attrs: { href: string } }> | undefined>;
    };
    const relativeLinks = await relativeHook.handler('<script type="module" src="/src/main.ts"></script>');
    expect(relativeLinks?.[0]?.attrs.href).toBe("./src/app.css?direct");

    const absoluteCollector = createVynnSsrCssPlugin();
    configureServe(absoluteCollector.plugin, "https://cdn.example.com/assets/");
    const absoluteServer = createServer(modules);
    const configureAbsoluteServer = absoluteCollector.plugin.configureServer as (
      server: ViteDevServer,
    ) => void;
    configureAbsoluteServer.call(absoluteCollector.plugin, absoluteServer.server);
    absoluteCollector.registerEntryUrl("/src/main.ts");
    const absoluteHook = absoluteCollector.plugin.transformIndexHtml as {
      handler(html: string): Promise<Array<{ attrs: { href: string } }> | undefined>;
    };
    const absoluteLinks = await absoluteHook.handler('<script type="module" src="/src/main.ts"></script>');
    expect(absoluteLinks?.[0]?.attrs.href).toBe("https://cdn.example.com/assets/src/app.css?direct");
  });

});
