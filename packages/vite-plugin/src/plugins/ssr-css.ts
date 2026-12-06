import { parseSync } from "oxc-parser";
import type { Plugin, ViteDevServer } from "vite";

export const VYNN_SSR_CSS_URL = "/@vynn/ssr.css";

type ModuleNode = {
  id: string | null;
  url: string;
  file: string | null;
  type?: "js" | "css";
  importedModules: Set<ModuleNode>;
};

type ClientEnvironment = {
  transformRequest(url: string): Promise<{ code?: string } | null>;
  moduleGraph: {
    getModuleByUrl(url: string): Promise<ModuleNode | undefined>;
    getModuleById?(id: string): ModuleNode | undefined;
  };
};

type SsrCssLinkResolver = (
  server: ViteDevServer,
  moduleIds?: Iterable<string>,
) => Promise<VynnSsrCssLink[]>;

const cssLinksByServer = new WeakMap<ViteDevServer, SsrCssLinkResolver>();

/** Resolve CSS links for a Vynn development request. */
export function getVynnSsrCssLinks(
  server: ViteDevServer,
  moduleIds?: Iterable<string>,
): Promise<VynnSsrCssLink[]> {
  return cssLinksByServer.get(server)?.(server, moduleIds) ?? Promise.resolve([]);
}

export type VynnSsrCssLink = {
  url: string;
  id: string;
};

export type VynnSsrCssLinkResolver = (
  moduleIds: ReadonlySet<string>,
) => Promise<VynnSsrCssLink[]>;

export type VynnSsrCssCollector = {
  plugin: Plugin;
  registerEntryUrl(url: string): void;
  getCssLinks(server: ViteDevServer, moduleIds?: Iterable<string>): Promise<VynnSsrCssLink[]>;
};

export function createVynnSsrCssPlugin(): VynnSsrCssCollector {
  let base = "/";
  let isServe = false;
  let devServer: ViteDevServer | undefined;

  const entryUrls = new Set<string>();
  const cachedCollections = new Map<string, VynnSsrCssLink[]>();
  const pendingCollections = new Map<string, Promise<VynnSsrCssLink[]>>();
  let cacheVersion = 0;

  function invalidateCssLinks(): void {
    cacheVersion++;
    cachedCollections.clear();
    pendingCollections.clear();
  }

  function getCachedCollection(
    server: ViteDevServer,
    rootUrls: Iterable<string>,
  ): Promise<VynnSsrCssLink[]> {
    const roots = [...new Set(rootUrls)].sort();
    if (roots.length === 0) return Promise.resolve([]);

    const key = JSON.stringify(roots);
    const cached = cachedCollections.get(key);
    if (cached) return Promise.resolve(cached);

    const pending = pendingCollections.get(key);
    if (pending) return pending;

    const version = cacheVersion;
    const request = collectCssLinks(server, roots)
      .then((links) => {
        if (version === cacheVersion) cachedCollections.set(key, links);
        return links;
      })
      .finally(() => {
        if (pendingCollections.get(key) === request) pendingCollections.delete(key);
      });

    pendingCollections.set(key, request);
    return request;
  }

  function getCachedCssLinks(
    server: ViteDevServer,
    moduleIds: Iterable<string> = [],
  ): Promise<VynnSsrCssLink[]> {
    const activeRoots = [
      ...new Set(
        Array.from(moduleIds, toClientModuleUrl).filter(
          (url): url is string => url !== undefined,
        ),
      ),
    ];

    return Promise.all([
      getCachedCollection(server, entryUrls),
      getCachedCollection(server, activeRoots),
    ]).then(([globalLinks, activeLinks]) => mergeCssLinks(globalLinks, activeLinks));
  }

  function registerEntryUrl(src: string): void {
    const url = normalizeEntryUrl(src, base);

    if (url && !url.startsWith("/@vite/client") && !entryUrls.has(url)) {
      entryUrls.add(url);
      invalidateCssLinks();
    }
  }

  const plugin: Plugin = {
    name: "vynn:ssr-css",

    config(_config, env) {
      isServe = env.command === "serve";

      if (env.command === "build") {
        return {
          build: {
            cssCodeSplit: false,
          },
        };
      }
    },

    configResolved(config) {
      base = config.base || "/";
      isServe = config.command === "serve";
    },

    transformIndexHtml: {
      order: "pre",

      async handler(html) {
        if (!isServe) return;

        const scriptRE = /<script\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi;

        for (const match of html.matchAll(scriptRE)) {
          const src = match[2];

          if (!src || /^(?:https?:)?\/\//i.test(src) || /^(?:data:|blob:)/i.test(src)) {
            continue;
          }

          registerEntryUrl(src);
        }

        const links = devServer ? await getCachedCssLinks(devServer) : [];

        return links.map(({ url, id }) => ({
          tag: "link" as const,
          injectTo: "head" as const,
          attrs: {
            rel: "stylesheet",
            href: joinBase(base, url.split("?", 1)[0] + "?direct"),
            "data-vite-dev-id": id,
          },
        }));
      },
    },

    hotUpdate() {
      invalidateCssLinks();
    },

    configureServer(server: ViteDevServer) {
      devServer = server;
      cssLinksByServer.set(server, getCachedCssLinks);

      server.middlewares.use((req, res, next) => {
        const requestUrl = new URL(req.url ?? "/", "http://vynn.local");

        if (stripBase(requestUrl.pathname, base) !== VYNN_SSR_CSS_URL) {
          next();
          return;
        }

        void getCachedCssLinks(server)
          .then((links) => {
            const css = links
              .map(
                ({ url }) =>
                  "@import url(" +
                  JSON.stringify(joinBase(base, url.split("?", 1)[0] + "?direct")) +
                  ");",
              )
              .join("\n");

            res.statusCode = 200;
            res.setHeader("Content-Type", "text/css; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
            res.end(css);
          })
          .catch(next);
      });
    },
  };

  return {
    plugin,
    registerEntryUrl,
    getCssLinks(server, moduleIds) {
      return getCachedCssLinks(server, moduleIds);
    },
  };
}

function mergeCssLinks(
  globalLinks: VynnSsrCssLink[],
  activeLinks: VynnSsrCssLink[],
): VynnSsrCssLink[] {
  const seen = new Set<string>();
  const merged: VynnSsrCssLink[] = [];

  for (const link of [...globalLinks, ...activeLinks]) {
    const key = process.platform === "win32" ? link.id.toLowerCase() : link.id;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(link);
  }

  return merged;
}

async function collectCssLinks(
  server: ViteDevServer,
  rootUrls: string[],
): Promise<VynnSsrCssLink[]> {
  const environment = server.environments.client as unknown as ClientEnvironment;
  const graph = environment.moduleGraph;

  const supportedRootUrls = rootUrls.filter(isSupportedEntryUrl);
  const rootResults = (
    await Promise.all(supportedRootUrls.map((url) => loadModule(environment, url)))
  ).filter((result): result is LoadedModule => result !== undefined);
  const rootModules = rootResults.map((result) => result.module);

  const modulesById = new Map<string, ModuleNode>();
  const dependenciesById = new Map<string, ModuleNode[]>();
  const scheduled = new Set<string>();
  const transformedModules = new Map(
    rootResults.map((result) => [getModuleIdentity(result.module), result.code]),
  );
  const queue: ModuleNode[] = [];

  function schedule(module: ModuleNode): void {
    const key = getModuleIdentity(module);
    if (!key || scheduled.has(key) || !isScriptModule(module) || isIgnoredModule(module)) {
      return;
    }

    scheduled.add(key);
    queue.push(module);
  }

  rootModules.forEach(schedule);

  // Transform independent branches concurrently. Only static JS imports are
  // followed; lazily loaded routes are supplied separately by the SSR render.
  const concurrency = 8;

  while (queue.length > 0) {
    const batch = queue.splice(0, concurrency);
    const transformed = await Promise.all(
      batch.map(async (initial) => {
        const key = getModuleIdentity(initial);

        // Entry modules were transformed while resolving their initial graph
        // nodes. Reuse their source; transform each shared dependency only once.
        if (transformedModules.has(key)) {
          return { module: initial, code: transformedModules.get(key) };
        }
        transformedModules.set(key, undefined);

        try {
          const result = await environment.transformRequest(initial.url);
          const module = (await graph.getModuleByUrl(initial.url)) ?? initial;
          transformedModules.set(getModuleIdentity(module), result?.code);
          return { module, code: result?.code };
        } catch (error) {
          const code = (error as { code?: string })?.code;

          if (code !== "ERR_OUTDATED_OPTIMIZED_DEP") {
            console.warn("[vynn:ssr-css] Could not process module: " + initial.url, error);
          }

          return { module: initial, code: undefined };
        }
      }),
    );

    for (const result of transformed) {
      const module = result.module;
      const key = getModuleIdentity(module);
      if (!key || modulesById.has(key) || isIgnoredModule(module)) continue;

      modulesById.set(key, module);

      // Vite's direct CSS transform owns CSS @import processing. Linking every
      // CSS child separately duplicated DaisyUI/Tailwind output and disturbed
      // cascade order, so CSS nodes are terminal graph nodes here.
      if (isCssModule(module)) {
        dependenciesById.set(key, []);
        continue;
      }

      const dependencies = getStaticDependencies(module, result.code).filter((dependency) => {
        if (
          isIgnoredModule(dependency) ||
          isGlobModule(dependency) ||
          isOptimizedDependency(dependency)
        ) {
          return false;
        }

        return isCssModule(dependency) || isScriptModule(dependency);
      });

      dependenciesById.set(key, dependencies);

      for (const dependency of dependencies) {
        if (isScriptModule(dependency)) {
          schedule(dependency);
        } else {
          const dependencyKey = getModuleIdentity(dependency);
          if (dependencyKey && !modulesById.has(dependencyKey)) {
            modulesById.set(dependencyKey, dependency);
            dependenciesById.set(dependencyKey, []);
          }
        }
      }
    }
  }

  const visitedModules = new Set<string>();
  const emittedStylesheets = new Set<string>();
  const links: VynnSsrCssLink[] = [];

  function visit(module: ModuleNode): void {
    const key = getModuleIdentity(module);
    if (!key || visitedModules.has(key) || isIgnoredModule(module)) return;
    visitedModules.add(key);

    if (isCssModule(module)) {
      const id = getCanonicalModulePath(module);
      const identity = process.platform === "win32" ? id.toLowerCase() : id;

      if (!emittedStylesheets.has(identity)) {
        emittedStylesheets.add(identity);
        links.push({
          url: module.url.split("?", 1)[0],
          id,
        });
      }

      return;
    }

    for (const dependency of dependenciesById.get(key) ?? []) {
      const resolved = modulesById.get(getModuleIdentity(dependency)) ?? dependency;
      visit(resolved);
    }
  }

  for (const root of rootModules) {
    const resolved = modulesById.get(getModuleIdentity(root)) ?? root;
    visit(resolved);
  }

  return links;
}

type LoadedModule = {
  module: ModuleNode;
  code?: string;
};

async function loadModule(
  environment: ClientEnvironment,
  url: string,
): Promise<LoadedModule | undefined> {
  try {
    const result = await environment.transformRequest(url);
    const module = await environment.moduleGraph.getModuleByUrl(url);

    if (!module) {
      console.warn("[vynn:ssr-css] Entry not found in module graph: " + url);
      return undefined;
    }

    return { module, code: result?.code };
  } catch (error) {
    const code = (error as { code?: string })?.code;

    if (code !== "ERR_OUTDATED_OPTIMIZED_DEP") {
      console.warn("[vynn:ssr-css] Could not process entry: " + url, error);
    }

    return undefined;
  }
}

function getStaticDependencies(module: ModuleNode, code?: string): ModuleNode[] {
  if (!code) return [];

  // Vite 8.3's staticImportedUrls also includes dynamic imports, including
  // imports generated by import.meta.glob(). Parse transformed source and retain
  // only static import and re-export declarations to keep lazy routes out.
  const staticSources = getStaticImportSources(code, module.id ?? module.url);
  if (staticSources.size === 0) return [];

  const imported = [...module.importedModules];
  const byReference = new Map<string, ModuleNode>();

  for (const dependency of imported) {
    byReference.set(dependency.url, dependency);
    if (dependency.id) byReference.set(dependency.id, dependency);
    byReference.set(stripQuery(dependency.url), dependency);
    if (dependency.id) byReference.set(stripQuery(dependency.id), dependency);
  }

  const dependencies: ModuleNode[] = [];
  const seen = new Set<string>();

  for (const source of staticSources) {
    const dependency = byReference.get(source) ?? byReference.get(stripQuery(source));
    if (!dependency) continue;

    const key = getModuleIdentity(dependency);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    dependencies.push(dependency);
  }

  return dependencies;
}

type ParsedNode = {
  type?: string;
  body?: ParsedNode[];
  source?: { value?: unknown };
};

function getStaticImportSources(code: string, filename: string): Set<string> {
  try {
    const parsed = parseSync(filename, code, {
      lang: "js",
      sourceType: "module",
      astType: "js",
      showSemanticErrors: false,
    }) as unknown as { program: ParsedNode };

    const sources = new Set<string>();

    for (const statement of parsed.program.body ?? []) {
      if (
        (statement.type === "ImportDeclaration" ||
          statement.type === "ExportNamedDeclaration" ||
          statement.type === "ExportAllDeclaration") &&
        typeof statement.source?.value === "string"
      ) {
        sources.add(statement.source.value);
      }
    }

    return sources;
  } catch {
    return new Set();
  }
}

function isSupportedEntryUrl(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return /\.(?:[cm]?[jt]sx?|css|pcss|postcss|scss|sass|less|styl|stylus)$/i.test(path);
}

function isGlobModule(module: ModuleNode): boolean {
  const id = module.id ?? module.file ?? module.url;
  return /[*{}]/.test(id) || /[*{}]/.test(module.url);
}

function isOptimizedDependency(module: ModuleNode): boolean {
  const id = (module.id ?? module.file ?? module.url).replace(/\\/g, "/");
  return /\/node_modules\/\.vite\/deps\//.test(id);
}

function isCssModule(module: ModuleNode): boolean {
  const id = (module.id ?? module.file ?? module.url).split(/[?#]/, 1)[0].replace(/\\/g, "/");
  const query = new URLSearchParams(module.url.split("?", 2)[1] ?? "");

  return (
    /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus)$/i.test(id) &&
    !query.has("inline") &&
    !query.has("raw") &&
    !query.has("url")
  );
}

function getModulePath(module: ModuleNode): string {
  return (module.file ?? module.id ?? module.url).split(/[?#]/, 1)[0].replace(/\\/g, "/");
}

function isScriptModule(module: ModuleNode): boolean {
  return /\.(?:[cm]?[jt]sx?)$/i.test(getModulePath(module));
}

function isServerEntryModule(module: ModuleNode): boolean {
  const filename = getModulePath(module).split("/").pop() ?? "";
  return /^(?:server|entry-server)\.[cm]?[jt]sx?$/i.test(filename);
}

function isIgnoredModule(module: ModuleNode): boolean {
  const path = getModulePath(module).toLowerCase();

  return (
    isGlobModule(module) ||
    isOptimizedDependency(module) ||
    isServerEntryModule(module) ||
    /\/coverage\//.test(path) ||
    /\/(?:__tests__|tests\/fixtures)\//.test(path) ||
    /\/jsdom\/lib\/jsdom\/browser\/default-stylesheet\.css$/.test(path) ||
    /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
  );
}

function getCanonicalModulePath(module: ModuleNode): string {
  return (module.id ?? module.file ?? module.url)
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, "/");
}

function getModuleIdentity(module: ModuleNode): string {
  const path = getCanonicalModulePath(module);
  return process.platform === "win32" ? path.toLowerCase() : path;
}

function toClientModuleUrl(moduleId: string): string | undefined {
  const id = moduleId.replace(/\\/g, "/").split(/[?#]/, 1)[0];

  if (!id || id.startsWith("\0") || id.startsWith("virtual:")) return undefined;
  if (id.startsWith("/@fs/")) return id;
  if (/^[A-Za-z]:\//.test(id)) return "/@fs/" + id;

  return id.startsWith("/") ? id : "/" + id.replace(/^\.\//, "");
}

function stripQuery(value: string): string {
  return value.split(/[?#]/, 1)[0];
}

function normalizeEntryUrl(src: string, base: string): string {
  const origin = "http://vynn.local";
  const baseUrl = new URL(base.startsWith("/") ? base : "/", origin);
  const url = new URL(src, baseUrl);

  let pathname = url.pathname;

  const basePath = base.startsWith("/") && base !== "/" ? base.replace(/\/+$/, "") : "";

  if (basePath && pathname.startsWith(basePath + "/")) {
    pathname = pathname.slice(basePath.length);
  }

  return pathname + url.search;
}

function stripBase(pathname: string, base: string): string {
  const basePath = base.startsWith("/") && base !== "/" ? base.replace(/\/+$/, "") : "";

  if (basePath && pathname.startsWith(basePath + "/")) {
    return pathname.slice(basePath.length);
  }

  return pathname;
}

function joinBase(base: string, pathname: string): string {
  if (/^https?:\/\//i.test(pathname)) return pathname;

  const path = "/" + pathname.replace(/^\/+/, "");

  if (base === "./") return "." + path;

  if (/^https?:\/\//i.test(base)) {
    return base.replace(/\/+$/, "") + path;
  }

  const prefix = base === "/" ? "" : "/" + base.replace(/^\/+|\/+$/g, "");

  return prefix + path;
}
