import type { Plugin, PreviewServer, ResolvedConfig, UserConfig, ViteDevServer } from "vite";
import type { RenderMode } from "../../types";

import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { VynnServerFunctionsOptions } from "../server-functions/index.ts";
import type { VynnSsrCssCollector } from "../ssr-css.ts";

import {
  handleVynnDevRequest,
  hasExternalViteDeployment,
  isRunnableViteEnvironment,
} from "../../host.ts";
import { DEFAULT_ENDPOINT } from "../server-functions/shared.ts";
import {
  createAuthoredServerEntry,
  createClientEntry,
  createDocumentServerEntry,
  createServerEntry,
  createSsrHandlerCode,
  readClientAssets,
  readSsrManifest,
} from "./documents.ts";
import { resolveEntries, toAbsoluteSpecifier } from "./entries.ts";
import {
  addBaseToRequestUrl,
  createWebRequest,
  getClientEntryDevUrl,
  isFrameworkRequest,
  isHtmlNavigation,
  isWebResponse,
  joinAssetBase,
  toDevUrl,
  writeResponse,
} from "./http.ts";
import {
  CLIENT_ENTRY_ID,
  type ClientAssets,
  RESOLVED_CLIENT_ENTRY_ID,
  RESOLVED_SERVER_ENTRY_ID,
  RESOLVED_SSR_HANDLER_ID,
  type ResolvedEntries,
  SERVER_ENTRY_ID,
  SSR_HANDLER_ID,
} from "./shared.ts";

export { CLIENT_ENTRY_ID, SERVER_ENTRY_ID, SSR_HANDLER_ID };

function normalizeFilePath(file: string): string {
  const path = resolve(file).replace(/\\/g, "/");
  return process.platform === "win32" ? path.toLowerCase() : path;
}

function mergeOptimizeDepsEntries(
  configuredEntries: string | string[] | undefined,
  vynnEntries: string[],
): string[] | undefined {
  const configured =
    typeof configuredEntries === "string"
      ? [configuredEntries]
      : configuredEntries ?? [];
  const entries = [...new Set([...configured, ...vynnEntries])];
  return entries.length > 0 ? entries : undefined;
}

type PluginOptions = {
  ssr: boolean;
  ssrMode: RenderMode;
  ssrCss?: VynnSsrCssCollector;
  serverFunctions?: VynnServerFunctionsOptions;
};

/**
 * App mode plugin
 *
 * - `ssr: true`: Vynn configures the standard client and server environments
 *   and emits a Fetch-compatible SSR service for deployment plugins to consume.
 * - `ssr: false`: Vynn server-renders the static document shell, then mounts
 *   the application into the existing body on the client.
 *
 * Vite can serve runnable SSR environments itself. When a deployment plugin
 * supplies a non-runnable SSR environment, Vynn automatically leaves request
 * dispatch to that integration. Neither mode requires a project-owned index.html.
 */
export function vynnAppPlugin({
  ssr,
  ssrMode,
  ssrCss,
  serverFunctions,
}: PluginOptions): Plugin {
  let resolvedConfig: ResolvedConfig | undefined;
  let entries = {} as ResolvedEntries;
  let clientOutDir = resolve(process.cwd(), "dist/client");
  let serverOutDir = resolve(process.cwd(), "dist/server");
  let documentOutDir = resolve(process.cwd(), "dist/.vynn-document");
  let base = "/";
  let isBuild = false;
  let serverFunctionEndpoint = DEFAULT_ENDPOINT;
  let hasExternalDeployment = false;
  let devServer: ViteDevServer | undefined;
  let restarting = false;
  const root = () => resolvedConfig?.root ?? process.cwd();

  return {
    name: "vynn-app-mode",

    config(userConfig, env): Omit<UserConfig, "plugins"> | null {
      // Standalone server functions trigger a separate Vite SSR build from
      // closeBundle(). That build owns its output directory (dist/server);
      // the CSR app's client configuration must not redirect it to dist/client.
      if (env.isSsrBuild && !ssr) return null;

      const projectRoot = resolve(userConfig.root || process.cwd());
      entries = resolveEntries(projectRoot, ssr);

      // Vite preview configuration.
      if (env.isPreview) {
        const previewConfig: Omit<UserConfig, "plugins"> = {
          appType: ssr ? "custom" : "spa",
          build: {
            outDir: "dist/client",
          },
        };

        if (ssr) {
          previewConfig.environments = {
            ssr: {
              build: {
                outDir: "dist/server",
              },
            },
          };
        }

        return previewConfig;
      }

      const optimizeEntries = [entries.clientFile, entries.appSpecifier, entries.documentSpecifier]
        .filter((entry): entry is string => !!entry && isAbsolute(entry) && existsSync(entry))
        .map((entry) => relative(projectRoot, entry).replace(/\\/g, "/"));
      const optimizeDepsEntries = mergeOptimizeDepsEntries(
        userConfig.optimizeDeps?.entries,
        optimizeEntries,
      );

      if (ssr) {
        const configuredSsrConditions = userConfig.ssr?.resolve?.conditions ?? [];
        const ssrConfig: Omit<UserConfig, "plugins"> = {
          appType: "custom",
          ssr: {
            ...userConfig.ssr,
            resolve: {
              ...userConfig.ssr?.resolve,
              // This controls conditional exports for non-externalized SSR
              // dependencies, including Vynn's own noExternal packages.
              conditions: [
                "node",
                "module",
                "development|production",
                ...configuredSsrConditions.filter((condition) =>
                  condition !== "node" &&
                  condition !== "browser" &&
                  condition !== "module" &&
                  condition !== "development|production",
                ),
              ],
            },
          },
          environments: {
            client: {
              build: {
                outDir: "dist/client",
                manifest: true,
                ssrManifest: true,
                rolldownOptions: {
                  input: {
                    client: entries.clientInput,
                  },
                },
              },
            },
            ssr: {
              consumer: "server",
              build: {
                outDir: "dist/server",
                // The SSR handler consumes the client environment's manifest.
                // Emitting another copy in dist/server only adds deployment weight.
                ssrManifest: false,
                // Public assets belong to the client output, not the SSR server bundle.
                copyPublicDir: false,
                minify: "oxc",
                rolldownOptions: {
                  input: {
                    index: SSR_HANDLER_ID,
                  },
                  output: {
                    entryFileNames: "index.js",
                  },
                },
              },
            },
          },
        };

        if (env.command === "serve" && optimizeDepsEntries) {
          ssrConfig.optimizeDeps = {
            entries: optimizeDepsEntries,
          };
        }

        // Build client and SSR environments together for a regular vite build.
        if (env.command === "build" && !env.isSsrBuild) {
          ssrConfig.builder = {};
        }

        return ssrConfig;
      }

      // Client-only rendering still server-renders the static document shell.
      // The temporary SSR environment emits a document-only renderer which
      // generates index.html at build time and serves the shell in development.
      const configuredSsrConditions = userConfig.ssr?.resolve?.conditions ?? [];
      const clientConfig: Omit<UserConfig, "plugins"> = {
        appType: "custom",
        ssr: {
          ...userConfig.ssr,
          resolve: {
            ...userConfig.ssr?.resolve,
            conditions: [
              "node",
              "module",
              "development|production",
              ...configuredSsrConditions.filter((condition) =>
                condition !== "node" &&
                condition !== "browser" &&
                condition !== "module" &&
                condition !== "development|production",
              ),
            ],
          },
        },
        environments: {
          client: {
            build: {
              outDir: "dist/client",
              manifest: true,
              rolldownOptions: {
                input: {
                  client: entries.clientInput,
                },
              },
            },
          },
          ssr: {
            consumer: "server",
            build: {
              outDir: "dist/.vynn-document",
              ssrManifest: false,
              copyPublicDir: false,
              minify: "oxc",
              rolldownOptions: {
                input: {
                  index: SSR_HANDLER_ID,
                },
                output: {
                  entryFileNames: "index.js",
                },
              },
            },
          },
        },
      };

      if (env.command === "serve" && optimizeDepsEntries) {
        clientConfig.optimizeDeps = {
          entries: optimizeDepsEntries,
        };
      }

      if (env.command === "build" && !env.isSsrBuild) {
        clientConfig.builder = {};
      }

      return clientConfig;
    },

    configEnvironment(name, environmentConfig) {
      if (name !== "ssr") return;

      environmentConfig.consumer = "server";
      environmentConfig.resolve ??= {};

      // The SSR environment may inherit the browser condition from Vite's
      // client defaults. Resolve Node entries first so dual client/server
      // packages never load browser-only runtime branches during SSR.
      const currentConditions = environmentConfig.resolve.conditions ?? [];
      environmentConfig.resolve.conditions = [
        "node",
        ...currentConditions.filter(
          (condition) => condition !== "node" && condition !== "browser",
        ),
      ];

      // Keep Vynn's framework runtime in the same SSR module graph. This is
      // important for owner/context identity when Vynn is workspace-linked.
      const current = environmentConfig.resolve.noExternal;
      if (current !== true) {
        const noExternal = current == null ? [] : Array.isArray(current) ? current : [current];
        environmentConfig.resolve.noExternal = [...noExternal, /^@vynn\//, "vynn-rewrite"];
      }
    },

    configResolved(config) {
      resolvedConfig = config;
      hasExternalDeployment = hasExternalViteDeployment(config);
      base = config.base || "/";
      isBuild = config.command === "build";
      const rawServerFunctionEndpoint = serverFunctions?.endpoint ?? DEFAULT_ENDPOINT;
      const basePrefix =
        base === "/" || base === "./" ? "" : base.startsWith("/") ? base.replace(/\/+$/, "") : "";
      serverFunctionEndpoint = basePrefix
        ? `${basePrefix}${rawServerFunctionEndpoint}`
        : rawServerFunctionEndpoint;

      const environments = (
        config as ResolvedConfig & {
          environments?: Record<string, { build?: { outDir?: string } }>;
        }
      ).environments;
      const clientBuild = environments?.client?.build;
      const serverBuild = environments?.ssr?.build;
      clientOutDir = resolve(
        config.root,
        clientBuild?.outDir ?? config.build.outDir ?? "dist/client",
      );
      serverOutDir = resolve(config.root, serverBuild?.outDir ?? "dist/server");
      // Never infer this from the generic SSR output directory: a separate
      // server-functions build may also use dist/server.
      documentOutDir = resolve(config.root, "dist/.vynn-document");
    },

    resolveId(id) {
      if (id === CLIENT_ENTRY_ID) return RESOLVED_CLIENT_ENTRY_ID;
      if (id.startsWith(`${CLIENT_ENTRY_ID}?`)) {
        return `${RESOLVED_CLIENT_ENTRY_ID}${id.slice(CLIENT_ENTRY_ID.length)}`;
      }
      if (id === SERVER_ENTRY_ID) return RESOLVED_SERVER_ENTRY_ID;
      if (id.startsWith(`${SERVER_ENTRY_ID}?`)) {
        return `${RESOLVED_SERVER_ENTRY_ID}${id.slice(SERVER_ENTRY_ID.length)}`;
      }
      if (id === SSR_HANDLER_ID) return RESOLVED_SSR_HANDLER_ID;
      return null;
    },

    async load(id) {
      if (id === RESOLVED_CLIENT_ENTRY_ID) {
        if (!entries.clientIsGenerated || !entries.appSpecifier) return null;
        return createClientEntry(entries.appSpecifier, entries.documentSpecifier!, ssr);
      }

      if (id === RESOLVED_SERVER_ENTRY_ID) {
        if (!ssr) {
          if (!entries.documentSpecifier) return null;
          return createDocumentServerEntry(entries.documentSpecifier, ssrMode);
        }
        if (entries.serverIsGenerated && entries.appSpecifier) {
          return createServerEntry(entries.appSpecifier, entries.documentSpecifier!, ssrMode);
        }
        if (entries.serverFile) {
          return createAuthoredServerEntry(toAbsoluteSpecifier(entries.serverFile), ssrMode);
        }
        return null;
      }

      if (id === RESOLVED_SSR_HANDLER_ID) {
        const consumer = (
          this as unknown as {
            environment?: { config?: { consumer?: string } };
          }
        ).environment?.config?.consumer;

        let assets: ClientAssets | null = null;
        let ssrManifest: Record<string, string[]> | null = null;
        if (isBuild && consumer === "server") {
          assets = await readClientAssets(clientOutDir);
          if (ssr) ssrManifest = await readSsrManifest(clientOutDir);
        }

        const clientEntryUrl = assets
          ? joinAssetBase(base, `/${assets.file}`)
          : getClientEntryDevUrl(entries, root(), base);

        const devCssLinks =
          !isBuild && ssrCss && devServer
            ? await ssrCss.getCssLinks(devServer)
            : undefined;

        return createSsrHandlerCode({
          clientEntryUrl,
          css: assets?.css ?? [],
          base,
          dev: !isBuild,
          serverFunctions: ssr && serverFunctions !== undefined && serverFunctions.enabled !== false,
          ssrManifest,
          devCssLinks,
          middlewareSpecifier: entries.middlewareFile
            ? toAbsoluteSpecifier(entries.middlewareFile)
            : null,
        });
      }

      return null;
    },

    hotUpdate: {
      order: "post",

      handler({ file, server }) {
        const changedFile = normalizeFilePath(file);
        const appChanged = !!entries.appSpecifier && isAbsolute(entries.appSpecifier) &&
          changedFile === normalizeFilePath(entries.appSpecifier);
        const documentChanged = !!entries.documentSpecifier && isAbsolute(entries.documentSpecifier) &&
          changedFile === normalizeFilePath(entries.documentSpecifier);
        if (!ssr || isBuild || (!appChanged && !documentChanged)) return;

        // Vite invokes this hook for each environment. Restart only once from
        // the client environment; a restart rebuilds both client and SSR graphs.
        if (this.environment.name !== "client" || restarting) return [];

        restarting = true;
        void server
          .restart()
          .catch((error: unknown) => {
            server.config.logger.error(
              "[Vynn App] Failed to restart the dev server after the root App or _document changed: " +
                (error instanceof Error ? error.message : String(error)),
            );
          })
          .finally(() => {
            restarting = false;
          });

        // Do not send the stale module update. Vite reloads the browser after
        // its WebSocket reconnects to the restarted server.
        return [];
      },
    },

    configureServer(server: ViteDevServer) {
      devServer = server;

      if (ssr && !isBuild && ssrCss) {
        const cssEntries = [entries.clientFile, entries.appSpecifier, entries.documentSpecifier].filter(
          (entry): entry is string => !!entry && isAbsolute(entry) && existsSync(entry),
        );
        if (cssEntries.length > 0) {
          for (const entry of cssEntries) ssrCss.registerEntryUrl(toDevUrl(root(), entry));
        } else {
          ssrCss.registerEntryUrl(getClientEntryDevUrl(entries, root(), base));
        }
      }

      // Deployment plugins that install a non-runnable SSR environment own
      // request dispatch. Keep CSS graph registration above for their handler.
      if (!isRunnableViteEnvironment(server.environments.ssr)) {
        if (ssr) return;
        throw new Error(
          "[Vynn App] Client-only mode requires a runnable SSR environment to render src/_document.tsx.",
        );
      }

      // Register the document middleware after Vite's own middlewares so real
      // assets, HMR, and module URLs are given first refusal.
      return () => {
        server.middlewares.use((req, res, next) => {
          if (!isHtmlNavigation(req) || isFrameworkRequest(req.url ?? "/")) {
            next();
            return;
          }

          void (async () => {
            const requestUrl = addBaseToRequestUrl(base, req.url ?? "/");
            const request = createWebRequest(req, requestUrl, res);
            const response = await handleVynnDevRequest(server, request);
            await writeResponse(res, response, {
              headers: server.config.server.headers,
            });
          })().catch((error: unknown) => {
            if (res.destroyed || res.writableEnded) return;
            if (res.headersSent) {
              res.destroy(error instanceof Error ? error : undefined);
              return;
            }
            if (isWebResponse(error)) {
              void writeResponse(res, error, {
                headers: server.config.server.headers,
              }).catch(next);
              return;
            }
            const viteError = error instanceof Error ? error : new Error(String(error));
            server.ssrFixStacktrace(viteError);
            next(viteError);
          });
        });
      };
    },

    configurePreviewServer(server: PreviewServer) {
      if (!ssr || hasExternalDeployment) return;

      // Vite's preview static middleware gets the first chance to serve built
      // files. Missing paths are dispatched through the built Fetch handler.
      return () => {
        let handlerPromise:
          | Promise<{
              handleRequest: (request: Request) => Promise<Response>;
            }>
          | undefined;

        server.middlewares.use((req, res, next) => {
          // Vite's preview base middleware strips the configured base before
          // post-hook middleware runs. Reconstruct the public URL for both
          // endpoint matching and the Fetch Request passed to the SSR handler.
          const requestUrl = addBaseToRequestUrl(base, req.url ?? "/");
          const pathname = new URL(requestUrl, "http://vynn.local").pathname;
          const isServerFunctionRequest =
            serverFunctions !== undefined && pathname === serverFunctionEndpoint;
          if (
            (!isHtmlNavigation(req) && !isServerFunctionRequest) ||
            isFrameworkRequest(req.url ?? "/")
          ) {
            next();
            return;
          }

          void (async () => {
            const handlerPath = resolve(serverOutDir, "index.js");
            handlerPromise ??= import(
              /* @vite-ignore */
              pathToFileURL(handlerPath).href
            );
            const handler = await handlerPromise;
            const response = await handler.handleRequest(createWebRequest(req, requestUrl, res));
            await writeResponse(res, response, {
              acceptEncoding: req.headers["accept-encoding"],
              headers: server.config.preview.headers,
            });
          })().catch((error: unknown) => {
            if (res.destroyed || res.writableEnded) return;
            if (res.headersSent) {
              res.destroy(error instanceof Error ? error : undefined);
              return;
            }
            if (isWebResponse(error)) {
              void writeResponse(res, error, {
                acceptEncoding: req.headers["accept-encoding"],
                headers: server.config.preview.headers,
              }).catch(next);
              return;
            }
            next(error);
          });
        });
      };
    },

    async writeBundle(outputOptions) {
      // Client-only builds use a temporary SSR bundle to execute _document.tsx
      // with empty children. Only the resulting document HTML ships.
      const consumer = this.environment?.config.consumer;
      const isSsrBuild = this.environment?.config.build.ssr;

      if (ssr || consumer !== "server" || !isSsrBuild || !outputOptions.dir) return;

      const outDir = resolve(outputOptions.dir);
      if (outDir !== documentOutDir) return;

      const handlerPath = resolve(outDir, "index.js");
      const handler = await import(pathToFileURL(handlerPath).href) as {
        handleRequest?: (request: Request) => Promise<Response>;
      };
      if (typeof handler.handleRequest !== "function") {
        throw new TypeError("[Vynn App] The document renderer bundle must export handleRequest().");
      }

      const response = await handler.handleRequest(new Request("http://vynn.local/"));
      if (!response.ok) {
        throw new Error(
          `[Vynn App] Rendering src/_document.tsx failed with HTTP ${response.status}.`,
        );
      }

      const html = await response.text();
      await mkdir(clientOutDir, { recursive: true });
      await writeFile(resolve(clientOutDir, "index.html"), html, "utf8");
      await rm(outDir, { recursive: true, force: true });
    },
  };
}
