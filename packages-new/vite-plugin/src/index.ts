import type { Plugin, PreviewServer, ViteDevServer } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseVynnSource,
  transformVynnModule,
  transformVynnServerModule,
  type VynnModuleTransformOptions
} from "@vynn-next/compiler";
import {
  transformServerFunctions,
  type ServerFunctionMetadata
} from "@vynn-new/server-functions/compiler";
import { DEFAULT_SERVER_FUNCTION_ENDPOINT } from "@vynn-new/server-functions";
import { transformFileRouterCalls } from "./file-router.js";
import { createProductionSSRHandlerCode } from "./production.js";

export type VynnSSRMode = false | "string" | "stream";

export interface VynnPluginOptions {
  /** Server rendering strategy. Defaults to false (client-side rendering). */
  readonly ssr?: VynnSSRMode;
  /** Files to compile. Defaults to JS/TS/JSX/TSX module extensions. */
  readonly include?: RegExp;
  /** Files to skip after the default node_modules exclusion. */
  readonly exclude?: RegExp;
  /** Client hydration entry relative to the Vite root. Defaults to src/entry-client.* when present. */
  readonly clientEntry?: string;
  /** Server rendering entry relative to the Vite root. Defaults to src/entry-server.* when present. */
  readonly serverEntry?: string;
  readonly runtimeIdentifier?: string;
  readonly clientRuntimeModule?: string;
  readonly serverRuntimeModule?: string;
  /** Enable function-level "use server" compilation and the development RPC endpoint. */
  readonly serverFunctions?: boolean | VynnServerFunctionsOptions;
}

export interface VynnServerFunctionsOptions {
  readonly endpoint?: string;
  readonly maxRequestBytes?: number;
  readonly allowedOrigins?: string[];
  readonly exposeErrors?: boolean;
}

/** Resolves the application's SSR mode. CSR is the default. */
export function getVynnSSRMode(options: Pick<VynnPluginOptions, "ssr"> = {}): VynnSSRMode {
  return options.ssr ?? false;
}

const defaultInclude = /\.[cm]?[jt]sx?$/i;
const nodeModulesPattern = /(^|\/)node_modules\//;
const clientEntryId = "virtual:vynn-client-entry";
const resolvedClientEntryId = "\0" + clientEntryId;
const clientServerFunctionRuntimeId = "virtual:vynn-new/server-functions/client-runtime";
const resolvedClientServerFunctionRuntimeId = "\0" + clientServerFunctionRuntimeId;
const serverServerFunctionRuntimeId = "virtual:vynn-new/server-functions/server-runtime";
const resolvedServerServerFunctionRuntimeId = "\0" + serverServerFunctionRuntimeId;
const productionSSRHandlerId = "virtual:vynn-production-ssr-handler";
const resolvedProductionSSRHandlerId = "\0" + productionSSRHandlerId;
const clientEntryCandidates = [
  "src/entry-client.tsx",
  "src/entry-client.jsx",
  "src/entry-client.ts",
  "src/entry-client.js"
];
const serverEntryCandidates = [
  "src/entry-server.tsx",
  "src/entry-server.jsx",
  "src/entry-server.ts",
  "src/entry-server.js"
];

function matches(pattern: RegExp, value: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

function findEntryFile(
  root: string,
  configuredPath: string | undefined,
  candidates: readonly string[],
  label: string
): string | null {
  if (configuredPath) {
    const absolute = resolve(root, configuredPath);
    if (!existsSync(absolute)) {
      throw new Error("[Vynn] The configured " + label + " entry does not exist: " + configuredPath);
    }
    return absolute;
  }

  for (const candidate of candidates) {
    const absolute = resolve(root, candidate);
    if (existsSync(absolute)) return absolute;
  }
  return null;
}

function findAppEntry(root: string): string | null {
  return findEntryFile(root, undefined, [
    "src/App.tsx",
    "src/App.jsx",
    "src/App.ts",
    "src/App.js",
    "src/app.tsx",
    "src/app.jsx",
    "src/app.ts",
    "src/app.js"
  ], "root component");
}

function toModuleUrl(root: string, file: string): string {
  return "/" + relative(root, file).replace(/\\/g, "/");
}

function createServerFunctionClientRuntime(
  endpoint: string,
  clientRuntimeModule: string
): string {
  return [
    'import { createServerReference as create } from ' + JSON.stringify(clientRuntimeModule) + ';',
    "export function createServerReference(id, getCaptures) {",
    "  return create(id, { endpoint: " + JSON.stringify(endpoint) + ", getCaptures });",
    "}",
    ""
  ].join("\n");
}

function createServerFunctionServerRuntime(
  endpoint: string,
  serverFunctionsModule: string,
  serverRuntimeModule: string,
  options: VynnServerFunctionsOptions
): string {
  return [
    'import { createServerFunctionHandler as createHandler, createServerReference as create } from ' + JSON.stringify(serverFunctionsModule) + ';',
    'import { serverFunctionContextAdapter } from ' + JSON.stringify(serverRuntimeModule) + ';',
    'export function createServerReference(implementation, id, getCaptures) {',
    '  return create(implementation, id, getCaptures, serverFunctionContextAdapter);',
    '}',
    'export const handleServerFunctionRequest = createHandler({',
    '  endpoint: ' + JSON.stringify(endpoint) + ',',
    '  maxRequestBytes: ' + JSON.stringify(options.maxRequestBytes) + ',',
    '  allowedOrigins: ' + JSON.stringify(options.allowedOrigins ?? []) + ',',
    '  exposeErrors: ' + JSON.stringify(options.exposeErrors ?? false) + ',',
    '  development: false,',
    '  resolveWithCaptures: true,',
    '  context: serverFunctionContextAdapter',
    '});',
    ''
  ].join("\n");
}

function applyBaseToEndpoint(base: string, endpoint: string): string {
  if (base === "/" || base === "./") return endpoint;

  let prefix = "";
  if (base.startsWith("/") && base !== "/") {
    prefix = base;
    if (prefix.endsWith("/")) prefix = prefix.slice(0, -1);
  }

  return prefix ? prefix + endpoint : endpoint;
}

function resolveProjectEntry(root: string, moduleUrl: string | null): string | null {
  if (!moduleUrl) return null;
  const relativePath = moduleUrl.startsWith("/") ? moduleUrl.slice(1) : moduleUrl;
  return resolve(root, relativePath);
}

type ServerFunctionModuleGraph = {
  getModuleIds(): Iterable<string>;
  getModuleInfo(id: string): { meta?: Record<string, unknown> } | null;
};

function collectServerFunctionReferences(
  graph: ServerFunctionModuleGraph,
  initial: ReadonlyMap<string, ServerFunctionMetadata>
): ServerFunctionMetadata[] {
  const references = new Map(initial);

  for (const id of graph.getModuleIds()) {
    const metadata = graph.getModuleInfo(id)?.meta?.vynnServerFunctions;
    if (!Array.isArray(metadata)) continue;

    for (const value of metadata) {
      if (!value || typeof value !== "object") continue;
      const reference = value as Partial<ServerFunctionMetadata>;
      if (
        typeof reference.id !== "string" ||
        typeof reference.moduleId !== "string" ||
        typeof reference.exportName !== "string"
      ) continue;

      references.set(reference.id, {
        id: reference.id,
        moduleId: reference.moduleId,
        exportName: reference.exportName
      });
    }
  }

  return [...references.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function createClientEntry(appModuleUrl: string, runtimeModule: string): string {
  return [
    'import { hydrate } from ' + JSON.stringify(runtimeModule) + ';',
    'import App from ' + JSON.stringify(appModuleUrl) + ';',
    'const container = document.querySelector("#app");',
    'if (!container) throw new Error("[Vynn] Missing #app hydration container.");',
    'const root = hydrate(() => App(), container);',
    'if (import.meta.hot) import.meta.hot.dispose(() => root.dispose());',
    ''
  ].join("\n");
}

function replaceClientEntry(html: string, clientEntryUrl: string | null): string {
  const clientScript = clientEntryUrl
    ? '<script type="module" src="' + clientEntryUrl + '"></script>'
    : '<script type="module" src="/@id/__x00__' + clientEntryId + '"></script>';
  const mainEntryPattern =
    /<script\b(?=[^>]*\bsrc=(["'])[^"']*\/src\/main\.[cm]?[jt]sx?(?:\?[^"']*)?\1)[^>]*>\s*<\/script>/i;

  if (mainEntryPattern.test(html)) {
    return html.replace(mainEntryPattern, clientScript);
  }

  if (clientEntryUrl && html.includes('src="' + clientEntryUrl + '"')) return html;

  const bodyEnd = html.toLowerCase().lastIndexOf("</body>");
  if (bodyEnd >= 0) {
    return html.slice(0, bodyEnd) + clientScript + html.slice(bodyEnd);
  }
  return html + clientScript;
}

function splitAtAppContainer(html: string): { prefix: string; suffix: string } {
  const opening = /<([a-z][\w:-]*)\b(?=[^>]*\bid=(["'])app\2)[^>]*>/i.exec(html);
  if (!opening) {
    throw new Error('[Vynn] SSR documents must contain an empty element with id="app".');
  }

  const openEnd = opening.index + opening[0].length;
  const closingPattern = new RegExp("</" + opening[1] + "\\s*>", "ig");
  closingPattern.lastIndex = openEnd;
  const closing = closingPattern.exec(html);
  if (!closing) {
    throw new Error('[Vynn] The #app hydration container is missing its closing tag.');
  }

  return {
    prefix: html.slice(0, openEnd),
    suffix: html.slice(closing.index)
  };
}

function copyNodeHeaders(requestHeaders: object): Headers {
  const headers = new Headers();
  const values = requestHeaders as Record<string, string | string[] | undefined>;
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    }
  }
  return headers;
}

function createWebRequest(request: {
  readonly url?: string;
  readonly method?: string;
  readonly headers: object;
}): Request {
  const headers = copyNodeHeaders(request.headers);
  const protocol = (headers.get("x-forwarded-proto") ?? "http").split(",")[0]!.trim();
  const host = headers.get("host") ?? "localhost";
  const url = new URL(request.url ?? "/", protocol + "://" + host);
  return new Request(url, { method: request.method === "HEAD" ? "HEAD" : "GET", headers });
}

function createRpcWebRequest(request: IncomingMessage): Request {
  const headers = copyNodeHeaders(request.headers);
  const protocol = (headers.get("x-forwarded-proto") ?? "http").split(",")[0]!.trim();
  const host = headers.get("host") ?? "localhost";
  const url = new URL(request.url ?? "/", protocol + "://" + host);
  const method = request.method ?? "GET";
  const init: RequestInit & { duplex?: "half" } = { method, headers };

  if (method !== "GET" && method !== "HEAD") {
    init.body = Readable.toWeb(request) as ReadableStream<Uint8Array>;
    init.duplex = "half";
  }

  return new Request(url, init);
}

async function writeRpcResponse(outgoing: ServerResponse, response: Response): Promise<void> {
  outgoing.statusCode = response.status;
  response.headers.forEach((value, name) => outgoing.setHeader(name, value));

  const cookies = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.();
  if (cookies?.length) outgoing.setHeader("set-cookie", cookies);

  if (!response.body) {
    outgoing.end();
    return;
  }

  const reader = response.body.getReader();
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (outgoing.destroyed) {
        await reader.cancel();
        return;
      }
      if (!outgoing.write(next.value)) {
        await new Promise<void>(resolveDrain => outgoing.once("drain", resolveDrain));
      }
    }
    if (!outgoing.destroyed) outgoing.end();
  } catch (error) {
    await reader.cancel(error);
    throw error;
  }
}

interface ServerRenderResponseState {
  readonly status?: number;
  readonly headers: Headers;
  readonly cookies: readonly string[];
}

interface ServerRenderResult {
  readonly body: string | ReadableStream<Uint8Array>;
  readonly response?: ServerRenderResponseState;
  readonly ready?: Promise<void>;
}

/** Determines whether a request is an application HTML document, including deep links. */
export function shouldHandleSSRDocumentRequest(
  request: Pick<IncomingMessage, "url" | "method" | "headers">,
  serverFunctionsEndpoint = DEFAULT_SERVER_FUNCTION_ENDPOINT
): boolean {
  const method = request.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") return false;

  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (
    pathname === serverFunctionsEndpoint ||
    pathname.startsWith("/@vite/") ||
    pathname.startsWith("/@id/") ||
    pathname.startsWith("/node_modules/")
  ) return false;

  const accept = request.headers.accept;
  return (Array.isArray(accept) ? accept.join(",") : accept ?? "").includes("text/html");
}

/** Applies request-scoped status, headers, and cookies to the Node response. */
interface SSRResponseTarget {
  statusCode: number;
  setHeader(name: string, value: string | number | readonly string[]): unknown;
}

export function applySSRResponseMetadata(
  outgoing: SSRResponseTarget,
  metadata?: ServerRenderResponseState
): void {
  outgoing.statusCode = metadata?.status ?? 200;
  const status = metadata?.status ?? 200;
  const isRedirect = status >= 300 && status < 400 && Boolean(metadata?.headers.get("location"));
  if (!isRedirect) outgoing.setHeader("content-type", "text/html; charset=utf-8");
  outgoing.setHeader("cache-control", "no-store");

  if (!metadata) return;

  metadata.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") outgoing.setHeader(name, value);
  });

  const responseHeaders = metadata.headers as Headers & { getSetCookie?: () => string[] };
  const headerCookies = responseHeaders.getSetCookie?.() ??
    (metadata.headers.get("set-cookie") ? [metadata.headers.get("set-cookie")!] : []);
  const cookies = [...headerCookies, ...metadata.cookies];
  if (cookies.length > 0) outgoing.setHeader("set-cookie", cookies);
}

interface ServerRuntime {
  renderToServer(
    App: () => unknown,
    mode: "string",
    request: Request
  ): Promise<ServerRenderResult>;
  renderToServer(
    App: () => unknown,
    mode: "stream",
    request: Request
  ): ServerRenderResult;
}

async function writeStream(
  response: {
    write(chunk: string | Uint8Array): boolean;
    once(event: "drain", listener: () => void): unknown;
    end(chunk?: string): void;
    destroyed: boolean;
  },
  body: ReadableStream<Uint8Array>,
  suffix: string
): Promise<void> {
  const reader = body.getReader();
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (response.destroyed) {
        await reader.cancel();
        return;
      }
      if (!response.write(next.value)) {
        await new Promise<void>(resolveDrain => response.once("drain", resolveDrain));
      }
    }
    if (!response.destroyed) response.end(suffix);
  } catch (error) {
    await reader.cancel(error);
    throw error;
  }
}

/** Shared transform function, also directly testable without starting Vite. */
export function transformVynnModuleForTarget(
  code: string,
  id: string,
  ssr: boolean,
  options: VynnPluginOptions = {},
  forceServerTransform = false
): string | null {
  if (id.startsWith("\0")) return null;
  if (ssr && getVynnSSRMode(options) === false && !forceServerTransform) return null;

  const filename = id.split("?")[0]!.replace(/\\/g, "/");
  const include = options.include ?? defaultInclude;

  if (
    !matches(include, filename) ||
    nodeModulesPattern.test(filename) ||
    (options.exclude && matches(options.exclude, filename))
  ) return null;

  const transformOptions: VynnModuleTransformOptions = {
    ...(options.runtimeIdentifier ? { runtimeIdentifier: options.runtimeIdentifier } : {}),
    runtimeModule: ssr
      ? options.serverRuntimeModule ?? "@vynn-next/server"
      : options.clientRuntimeModule ?? "@vynn-next/render"
  };

  const targetCode = ssr
    ? resolveServerComponentImports(code, filename)
    : code;
  const transformed = ssr
    ? transformVynnServerModule(targetCode, filename, transformOptions)
    : transformVynnModule(targetCode, filename, transformOptions);

  return transformed === code ? null : transformed;
}


type ASTRecord = Record<string, unknown>;

function record(value: unknown): ASTRecord | undefined {
  return typeof value === "object" && value !== null
    ? value as ASTRecord
    : undefined;
}

function importSpecifierText(source: string, specifier: ASTRecord): string {
  const start = specifier.start;
  const end = specifier.end;
  if (typeof start !== "number" || typeof end !== "number" || start < 0 || end < start) {
    throw new Error("[Vynn] Invalid import specifier range during SSR component resolution.");
  }
  return source.slice(start, end);
}

/**
 * Attach root-relative Vite module IDs to simple lazy(() => import("..."))
 * declarations. Calls with an explicit third argument are left untouched.
 */
export async function instrumentLazyModuleIds(
  source: string,
  filename: string,
  root: string,
  resolveImport: (
    source: string,
    importer: string
  ) => Promise<{ readonly id?: string } | null | undefined>
): Promise<string> {
  if (!source.includes("lazy") || !/\bimport\s*\(/.test(source)) return source;

  const ast = record(parseVynnSource(source, filename).ast);
  const body = Array.isArray(ast?.body) ? ast.body : [];
  const bindings = new Set<string>();

  for (const value of body) {
    const statement = record(value);
    if (
      statement?.type !== "ImportDeclaration" ||
      record(statement.source)?.value !== "@vynn-next/render" ||
      statement.importKind === "type"
    ) continue;

    for (const value of Array.isArray(statement.specifiers) ? statement.specifiers : []) {
      const specifier = record(value);
      if (specifier?.type !== "ImportSpecifier" || specifier.importKind === "type") continue;
      const imported = record(specifier.imported);
      const local = record(specifier.local);
      const importedName = typeof imported?.name === "string"
        ? imported.name
        : typeof imported?.value === "string"
          ? imported.value
          : undefined;
      if (importedName === "lazy" && typeof local?.name === "string") {
        bindings.add(local.name);
      }
    }
  }

  if (bindings.size === 0) return source;

  const calls: ASTRecord[] = [];
  const visited = new WeakSet<object>();
  const visit = (value: unknown): void => {
    const node = record(value);
    if (!node || visited.has(node)) return;
    visited.add(node);

    if (node.type === "CallExpression") {
      const callee = record(node.callee);
      if (callee?.type === "Identifier" && typeof callee.name === "string" && bindings.has(callee.name)) {
        calls.push(node);
      }
    }

    for (const [key, child] of Object.entries(node)) {
      if (key === "parent" || key === "loc" || key === "range" || key === "comments" || key === "tokens") {
        continue;
      }
      if (Array.isArray(child)) {
        for (const item of child) visit(item);
      } else if (typeof child === "object" && child !== null) {
        visit(child);
      }
    }
  };
  visit(ast);

  const edits: Array<{ position: number; text: string }> = [];
  for (const call of calls) {
    const args = Array.isArray(call.arguments)
      ? call.arguments.map(record).filter((item): item is ASTRecord => item !== undefined)
      : [];
    if (args.length === 0 || args.length > 2) continue;

    const loader = args[0]!;
    if (loader.type !== "ArrowFunctionExpression" && loader.type !== "FunctionExpression") continue;

    const imports: string[] = [];
    const loaderVisited = new WeakSet<object>();
    const visitLoader = (value: unknown): void => {
      const node = record(value);
      if (!node || loaderVisited.has(node)) return;
      loaderVisited.add(node);

      if (node.type === "ImportExpression") {
        const specifier = record(node.source);
        imports.push(
          specifier?.type === "Literal" && typeof specifier.value === "string"
            ? specifier.value
            : ""
        );
        return;
      }

      for (const [key, child] of Object.entries(node)) {
        if (key === "parent" || key === "loc" || key === "range" || key === "comments" || key === "tokens") {
          continue;
        }
        if (Array.isArray(child)) {
          for (const item of child) visitLoader(item);
        } else if (typeof child === "object" && child !== null) {
          visitLoader(child);
        }
      }
    };
    visitLoader(loader);

    if (imports.length !== 1 || !imports[0]) continue;

    let resolved: { readonly id?: string } | null | undefined;
    try {
      resolved = await resolveImport(imports[0], filename);
    } catch {
      continue;
    }
    if (!resolved?.id || resolved.id.startsWith("\0")) continue;

    const cleanId = resolved.id.replace(/\\/g, "/").split(/[?#]/, 1)[0]!;
    let moduleId = cleanId;
    if (cleanId.startsWith("/") || /^[A-Za-z]:\//.test(cleanId)) {
      const relativeId = relative(root, cleanId).replace(/\\/g, "/");
      if (relativeId && relativeId !== ".." && !relativeId.startsWith("../")) {
        moduleId = relativeId.replace(/^\.\//, "");
      }
    } else {
      moduleId = cleanId.replace(/^\.\//, "").replace(/^\/+/, "");
    }

    const lastArgument = args[args.length - 1]!;
    if (typeof lastArgument.end !== "number") continue;
    edits.push({
      position: lastArgument.end,
      text: args.length === 1
        ? ", undefined, " + JSON.stringify(moduleId)
        : ", " + JSON.stringify(moduleId)
    });
  }

  if (edits.length === 0) return source;
  edits.sort((left, right) => right.position - left.position);
  let output = source;
  for (const edit of edits) {
    output = output.slice(0, edit.position) + edit.text + output.slice(edit.position);
  }
  return output;
}

/**
 * Resolve render-owned components to their server counterparts for SSR.
 * User modules keep one source import: the browser receives DOM blocks while
 * Vite's server transform receives the streaming server implementations.
 */
function resolveServerComponentImports(source: string, filename: string): string {
  const ast = record(parseVynnSource(source, filename).ast);
  const body = Array.isArray(ast?.body) ? ast.body : [];
  const edits: Array<{ start: number; end: number; text: string }> = [];

  for (const statementValue of body) {
    const statement = record(statementValue);
    const importSource = record(statement?.source)?.value;
    const isRenderImport = importSource === "@vynn-next/render";
    const isRouterImport = importSource === "@vynn-new/router";
    if (
      statement?.type !== "ImportDeclaration" ||
      (!isRenderImport && !isRouterImport) ||
      statement.importKind === "type"
    ) continue;

    const specifiers = Array.isArray(statement.specifiers)
      ? statement.specifiers.map(record).filter((item): item is ASTRecord => item !== undefined)
      : [];
    const redirected: ASTRecord[] = [];
    const retained: ASTRecord[] = [];

    for (const specifier of specifiers) {
      const imported = record(specifier.imported);
      const importedName = typeof imported?.name === "string"
        ? imported.name
        : typeof imported?.value === "string"
          ? imported.value
          : undefined;
      const isServerRenderComponent = isRenderImport &&
        (importedName === "Await" || importedName === "Catch" || importedName === "createContext" || importedName === "lazy" || importedName === "Portal");
      const isServerRouterComponent = isRouterImport &&
        (importedName === "Link" || importedName === "Router" || importedName === "RouteOutlet" || importedName === "redirect");
      if (
        specifier.type === "ImportSpecifier" &&
        specifier.importKind !== "type" &&
        (isServerRenderComponent || isServerRouterComponent)
      ) {
        redirected.push(specifier);
      } else {
        retained.push(specifier);
      }
    }

    if (redirected.length === 0) continue;

    const makeImports = (items: ASTRecord[], moduleName: string): string => {
      const defaults = items.filter(item => item.type === "ImportDefaultSpecifier");
      const namespaces = items.filter(item => item.type === "ImportNamespaceSpecifier");
      const named = items.filter(item => item.type === "ImportSpecifier");
      const output: string[] = [];

      for (const item of defaults) {
        const local = record(item.local)?.name;
        if (typeof local === "string") {
          output.push("import " + local + " from " + JSON.stringify(moduleName) + ";");
        }
      }
      for (const item of namespaces) {
        const local = record(item.local)?.name;
        if (typeof local === "string") {
          output.push("import * as " + local + " from " + JSON.stringify(moduleName) + ";");
        }
      }
      if (named.length > 0) {
        output.push(
          "import { " + named.map(item => importSpecifierText(source, item)).join(", ") +
          " } from " + JSON.stringify(moduleName) + ";"
        );
      }
      return output.join("\n");
    };

    const start = statement.start;
    const end = statement.end;
    if (typeof start !== "number" || typeof end !== "number") {
      throw new Error("[Vynn] Invalid import declaration range during SSR component resolution.");
    }

    const replacement = [
      makeImports(retained, importSource as string),
      makeImports(
        redirected,
        isRouterImport ? "@vynn-new/router/server" : "@vynn-next/server"
      )
    ].filter(Boolean).join("\n");
    edits.push({ start, end, text: replacement });
  }

  if (edits.length === 0) return source;
  edits.sort((left, right) => right.start - left.start);
  let output = source;
  for (const edit of edits) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return output;
}

/**
 * Vite integration for Vynn JSX modules.
 *
 * CSR is the default. With SSR enabled, Vynn handles HTML document requests
 * (including nested paths) using src/entry-server.* and src/entry-client.*.
 * The server entry renders each request; the client entry hydrates the DOM.
 * Projects without explicit entries retain the src/App.* compatibility path.
 */
export function vynn(options: VynnPluginOptions = {}): Plugin {
  const ssrMode = getVynnSSRMode(options);
  const serverFunctionsEnabled = Boolean(options.serverFunctions);
  const serverFunctionsOptions =
    typeof options.serverFunctions === "object" ? options.serverFunctions : {};
  const serverFunctionsEndpoint =
    serverFunctionsOptions.endpoint ?? DEFAULT_SERVER_FUNCTION_ENDPOINT;
  const serverFunctionReferences = new Map<string, ServerFunctionMetadata>();
  let root = process.cwd();
  let isBuild = false;
  let clientOutDir = resolve(root, "dist/client");
  let serverOutDir = resolve(root, "dist/server");
  let resolvedServerFunctionsEndpoint = serverFunctionsEndpoint;
  let appModuleUrl: string | null = null;
  let clientEntryModuleUrl: string | null = null;
  let serverEntryModuleUrl: string | null = null;
  let serverFunctionsClientModuleUrl: string | null = null;
  let serverFunctionsServerModuleUrl: string | null = null;
  const fileRouteImporters = new Map<string, Set<string>>();

  return {
    name: "vite-plugin-vynn-next",
    enforce: "pre",

    config(userConfig, env) {
      if (env.isPreview) {
        if (ssrMode === false) return { appType: "spa" };

        const configuredEnvironments = userConfig.environments ?? {};
        const clientEnvironment = configuredEnvironments.client ?? {};
        const serverEnvironment = configuredEnvironments.ssr ?? {};
        return {
          appType: "custom",
          environments: {
            ...configuredEnvironments,
            client: {
              ...clientEnvironment,
              build: {
                ...clientEnvironment.build,
                outDir: clientEnvironment.build?.outDir ?? "dist/client"
              }
            },
            ssr: {
              ...serverEnvironment,
              consumer: "server",
              build: {
                ...serverEnvironment.build,
                outDir: serverEnvironment.build?.outDir ?? "dist/server"
              }
            }
          }
        };
      }
      if (ssrMode === false && !serverFunctionsEnabled) return null;

      const configuredNoExternal = userConfig.ssr?.noExternal;
      const noExternal = configuredNoExternal === true
        ? true
        : [
            ...(Array.isArray(configuredNoExternal)
              ? configuredNoExternal
              : configuredNoExternal == null
                ? []
                : [configuredNoExternal]),
            "@vynn-new/reactivity",
            "@vynn-next/server",
            "@vynn-next/render",
            "@vynn-new/server-functions",
            "@vynn-new/router"
          ];

      if (env.command === "build" && ssrMode !== false) {
        const configuredEnvironments = userConfig.environments ?? {};
        const clientEnvironment = configuredEnvironments.client ?? {};
        const serverEnvironment = configuredEnvironments.ssr ?? {};
        const clientBuild = clientEnvironment.build ?? {};
        const serverBuild = serverEnvironment.build ?? {};
        const clientRolldown = clientBuild.rolldownOptions ?? {};
        const serverRolldown = serverBuild.rolldownOptions ?? {};
        const projectRoot = resolve(userConfig.root ?? process.cwd());

        return {
          appType: "custom" as const,
          builder: userConfig.builder ?? {},
          ssr: {
            ...userConfig.ssr,
            noExternal
          },
          environments: {
            ...configuredEnvironments,
            client: {
              ...clientEnvironment,
              build: {
                ...clientBuild,
                outDir: clientBuild.outDir ?? "dist/client",
                manifest: true,
                rolldownOptions: {
                  ...clientRolldown,
                  input: clientRolldown.input ?? resolve(projectRoot, "index.html")
                }
              }
            },
            ssr: {
              ...serverEnvironment,
              consumer: "server",
              build: {
                ...serverBuild,
                outDir: serverBuild.outDir ?? "dist/server",
                copyPublicDir: false,
                ssrManifest: false,
                rolldownOptions: {
                  ...serverRolldown,
                  input: productionSSRHandlerId,
                  output: {
                    ...(serverRolldown.output ?? {}),
                    entryFileNames: "index.js"
                  }
                }
              }
            }
          }
        };
      }

      return {
        ...(ssrMode === false ? {} : { appType: "custom" as const }),
        ssr: {
          ...userConfig.ssr,
          noExternal
        }
      };
    },

    configResolved(config) {
      root = config.root;
      isBuild = config.command === "build";
      resolvedServerFunctionsEndpoint = applyBaseToEndpoint(config.base || "/", serverFunctionsEndpoint);
      const environments = (config as typeof config & {
        environments?: Record<string, { build?: { outDir?: string } }>;
      }).environments;
      clientOutDir = resolve(root, environments?.client?.build?.outDir ?? "dist/client");
      serverOutDir = resolve(root, environments?.ssr?.build?.outDir ?? "dist/server");
      if (serverFunctionsEnabled) {
        serverFunctionsClientModuleUrl = fileURLToPath(
          import.meta.resolve("@vynn-new/server-functions/client")
        );
        serverFunctionsServerModuleUrl = fileURLToPath(
          import.meta.resolve("@vynn-new/server-functions/server")
        );
      }
      if (ssrMode !== false) {
        const clientEntryFile = findEntryFile(
          root,
          options.clientEntry,
          clientEntryCandidates,
          "client"
        );
        const serverEntryFile = findEntryFile(
          root,
          options.serverEntry,
          serverEntryCandidates,
          "server"
        );

        clientEntryModuleUrl = clientEntryFile ? toModuleUrl(root, clientEntryFile) : null;
        serverEntryModuleUrl = serverEntryFile ? toModuleUrl(root, serverEntryFile) : null;

        // Keep the original App.tsx convention as a fallback for projects that
        // have not introduced explicit client/server entries yet.
        if (!clientEntryModuleUrl || !serverEntryModuleUrl) {
          const appFile = findAppEntry(root);
          if (!appFile) {
            throw new Error(
              "[Vynn] SSR requires src/entry-server.* and src/entry-client.*, or a root component at src/App.tsx."
            );
          }
          appModuleUrl = toModuleUrl(root, appFile);
        }
      }
    },

    resolveId(id) {
      if (id === clientEntryId) return resolvedClientEntryId;
      if (id === clientServerFunctionRuntimeId) return resolvedClientServerFunctionRuntimeId;
      if (id === serverServerFunctionRuntimeId) return resolvedServerServerFunctionRuntimeId;
      if (id === productionSSRHandlerId) return resolvedProductionSSRHandlerId;
      return null;
    },

    async load(id) {
      if (id === resolvedClientServerFunctionRuntimeId) {
        if (!serverFunctionsClientModuleUrl) {
          throw new Error("[Vynn] Server functions are disabled or their client runtime is unavailable.");
        }
        return createServerFunctionClientRuntime(
          resolvedServerFunctionsEndpoint,
          serverFunctionsClientModuleUrl
        );
      }

      if (id === resolvedServerServerFunctionRuntimeId) {
        if (!serverFunctionsEnabled || !serverFunctionsServerModuleUrl) {
          throw new Error("[Vynn] Server functions are disabled or their server runtime is unavailable.");
        }
        return createServerFunctionServerRuntime(
          resolvedServerFunctionsEndpoint,
          serverFunctionsServerModuleUrl,
          options.serverRuntimeModule ?? "@vynn-next/server",
          serverFunctionsOptions
        );
      }

      if (id === resolvedProductionSSRHandlerId) {
        const templatePath = resolve(clientOutDir, "index.html");
        let template: string;
        try {
          template = await readFile(templatePath, "utf8");
        } catch (error) {
          throw new Error(
            "[Vynn] The production SSR build requires the completed client document at " +
              templatePath + ". Ensure the client environment builds before the SSR environment.",
            { cause: error }
          );
        }
        const { prefix, suffix } = splitAtAppContainer(template);
        let productionServerFunctionReferences: ServerFunctionMetadata[] = [];
        if (serverFunctionsEnabled) {
          const stagedManifestPath = resolve(root, "node_modules/.cache/vynn/server-functions-manifest.json");
          try {
            const stagedManifest = JSON.parse(await readFile(stagedManifestPath, "utf8")) as {
              version?: number;
              functions?: Array<ServerFunctionMetadata & { moduleId: string }>;
            };
            if (stagedManifest.version !== 1 || !Array.isArray(stagedManifest.functions)) {
              throw new Error("Invalid server-function manifest.");
            }
            productionServerFunctionReferences = stagedManifest.functions.map(reference => ({
              ...reference,
              moduleId: resolve(root, reference.moduleId)
            }));
          } catch (error) {
            throw new Error(
              "[Vynn] The client build did not produce a valid server-function manifest at " +
                stagedManifestPath + ".",
              { cause: error }
            );
          }
        }
        return createProductionSSRHandlerCode({
          serverEntryModuleUrl: resolveProjectEntry(root, serverEntryModuleUrl),
          appModuleUrl: resolveProjectEntry(root, appModuleUrl),
          serverRuntimeModule: options.serverRuntimeModule ?? "@vynn-next/server",
          serverFunctions: serverFunctionsEnabled,
          serverFunctionsModule: serverFunctionsServerModuleUrl ?? undefined,
          serverFunctionReferences: productionServerFunctionReferences.map(reference => ({
            ...reference,
            moduleId: reference.moduleId.replace(/\\/g, "/")
          })),
          endpoint: resolvedServerFunctionsEndpoint,
          mode: ssrMode === "string" ? "string" : "stream",
          prefix,
          suffix
        });
      }

      if (id !== resolvedClientEntryId || !appModuleUrl || clientEntryModuleUrl) return null;
      return createClientEntry(
        appModuleUrl,
        options.clientRuntimeModule ?? "@vynn-next/render"
      );
    },

    transformIndexHtml(html) {
      if (!isBuild || ssrMode === false) return html;
      return replaceClientEntry(html, clientEntryModuleUrl);
    },

    async transform(code, id, transformOptions) {
      const environmentConsumer = (this as unknown as {
        environment?: { config?: { consumer?: string } };
      }).environment?.config?.consumer;
      const ssr = environmentConsumer === "server" ||
        (environmentConsumer !== "client" && transformOptions?.ssr === true);
      let targetCode = code;
      let serverFunctionTransform: ReturnType<typeof transformServerFunctions> = null;

      if (serverFunctionsEnabled) {
        const filename = id.split("?")[0]!.replace(/\\/g, "/");
        const include = options.include ?? defaultInclude;
        if (
          !id.startsWith("\0") &&
          matches(include, filename) &&
          !nodeModulesPattern.test(filename) &&
          !(options.exclude && matches(options.exclude, filename))
        ) {
          serverFunctionTransform = transformServerFunctions(code, id, {
            root,
            target: ssr ? "server" : "client",
            runtimeModule: ssr
              ? serverServerFunctionRuntimeId
              : clientServerFunctionRuntimeId
          });

          if (serverFunctionTransform) {
            targetCode = serverFunctionTransform.code;
            for (const reference of serverFunctionTransform.functions) {
              serverFunctionReferences.set(reference.id, reference);
            }
          }
        }
      }

      const filename = id.split("?")[0]!.replace(/\\\\/g, "/");
      // Rebuild this importer's route-directory subscriptions on every transform.
      for (const importers of fileRouteImporters.values()) importers.delete(filename);
      for (const [directory, importers] of fileRouteImporters) {
        if (importers.size === 0) fileRouteImporters.delete(directory);
      }

      const fileRouterOutput = transformFileRouterCalls(
        targetCode,
        filename,
        root,
        filePath => this.addWatchFile(filePath),
        directory => {
          let importers = fileRouteImporters.get(directory);
          if (!importers) {
            importers = new Set<string>();
            fileRouteImporters.set(directory, importers);
          }
          importers.add(filename);
        }
      );
      const fileRouterChanged = fileRouterOutput !== null;
      if (fileRouterOutput !== null) targetCode = fileRouterOutput;

      const lazyInstrumented = await instrumentLazyModuleIds(
        targetCode,
        filename,
        root,
        async (specifier, importer) => this.resolve(specifier, importer, { skipSelf: true })
      );

      const transformed = transformVynnModuleForTarget(
        lazyInstrumented,
        id,
        ssr,
        options,
        ssr && serverFunctionTransform !== null
      );

      if (transformed !== null) {
        return {
          code: transformed,
          map: null,
          ...(serverFunctionTransform
            ? { meta: { vynnServerFunctions: serverFunctionTransform.functions } }
            : {})
        };
      }

      if (serverFunctionTransform || fileRouterChanged || lazyInstrumented !== targetCode) {
        return {
          code: lazyInstrumented,
          map: null,
          ...(serverFunctionTransform
            ? { meta: { vynnServerFunctions: serverFunctionTransform.functions } }
            : {})
        };
      }

      return null;
    },

    async writeBundle(outputOptions) {
      if (!isBuild) return;
      const environment = (this as unknown as {
        environment?: { config?: { consumer?: string; build?: { outDir?: string } } };
      }).environment;
      const consumer = environment?.config?.consumer;
      const stagedManifestPath = resolve(root, "node_modules/.cache/vynn/server-functions-manifest.json");

      if (consumer === "client" && serverFunctionsEnabled) {
        const references = collectServerFunctionReferences(this, serverFunctionReferences);
        const stagedManifest = {
          version: 1,
          functions: references.map(reference => ({
            id: reference.id,
            moduleId: relative(root, reference.moduleId).replace(/\\/g, "/"),
            exportName: reference.exportName
          }))
        };
        await mkdir(resolve(root, "node_modules/.cache/vynn"), { recursive: true });
        await writeFile(
          stagedManifestPath,
          JSON.stringify(stagedManifest, null, 2) + "\n",
          "utf8"
        );
        return;
      }

      if (consumer !== "server") return;

      const configuredOutDir = outputOptions.dir ?? environment?.config?.build?.outDir ?? serverOutDir;
      const outDir = isAbsolute(configuredOutDir) ? configuredOutDir : resolve(root, configuredOutDir);
      await mkdir(outDir, { recursive: true });
      await writeFile(
        resolve(outDir, "package.json"),
        JSON.stringify({ type: "module" }, null, 2) + "\n",
        "utf8"
      );

      let references: Array<ServerFunctionMetadata & { moduleId: string }> = [];
      if (serverFunctionsEnabled) {
        try {
          const stagedManifest = JSON.parse(await readFile(stagedManifestPath, "utf8")) as {
            version?: number;
            functions?: Array<ServerFunctionMetadata & { moduleId: string }>;
          };
          if (stagedManifest.version !== 1 || !Array.isArray(stagedManifest.functions)) {
            throw new Error("Invalid server-function manifest.");
          }
          references = stagedManifest.functions;
        } catch (error) {
          throw new Error(
            "[Vynn] The client build did not produce a valid server-function manifest at " +
              stagedManifestPath + ".",
            { cause: error }
          );
        }
      } else {
        references = [...serverFunctionReferences.values()].map(reference => ({
          ...reference,
          moduleId: relative(root, reference.moduleId).replace(/\\/g, "/")
        }));
      }

      const serverFunctionManifest = {
        version: 1,
        functions: references
          .sort((left, right) => left.id.localeCompare(right.id))
          .map(reference => ({
            id: reference.id,
            moduleId: reference.moduleId,
            exportName: reference.exportName
          }))
      };
      await writeFile(
        resolve(outDir, "server-functions-manifest.json"),
        JSON.stringify(serverFunctionManifest, null, 2) + "\n",
        "utf8"
      );
    },

    configurePreviewServer(server: PreviewServer) {
      if (ssrMode === false) return;
      let handlerPromise: Promise<(request: Request) => Promise<Response>> | undefined;
      const getHandler = () => {
        handlerPromise ??= (async () => {
          const entryUrl = pathToFileURL(resolve(serverOutDir, "index.js")).href;
          const module = await import(entryUrl) as {
            handleRequest?: (request: Request) => Promise<Response>;
            default?: { fetch?: (request: Request) => Promise<Response> };
          };
          const handleRequest = module.handleRequest ?? module.default?.fetch;
          if (typeof handleRequest !== "function") {
            throw new Error("[Vynn] The production SSR bundle must export handleRequest(request).");
          }
          return handleRequest;
        })();
        return handlerPromise;
      };

      return () => {
        server.middlewares.use((incoming, outgoing, next) => {
          const pathname = new URL(incoming.url ?? "/", "http://localhost").pathname;
          const isServerFunctionRequest =
            serverFunctionsEnabled && pathname === resolvedServerFunctionsEndpoint;
          if (
            !isServerFunctionRequest &&
            !shouldHandleSSRDocumentRequest(incoming, resolvedServerFunctionsEndpoint)
          ) {
            next();
            return;
          }

          void (async () => {
            const request = isServerFunctionRequest
              ? createRpcWebRequest(incoming)
              : createWebRequest(incoming);
            const handleRequest = await getHandler();
            const response = await handleRequest(request);
            await writeRpcResponse(outgoing, response);
          })().catch((error: unknown) => {
            if (outgoing.destroyed || outgoing.writableEnded) return;
            const viteError = error instanceof Error ? error : new Error(String(error));
            if (outgoing.headersSent) {
              outgoing.destroy(viteError);
              return;
            }
            next(viteError);
          });
        });
      };
    },

    handleHotUpdate({ file, modules, server }) {
      const changedFile = resolve(file);
      const updatedModules = new Set(modules);

      for (const [directory, importers] of fileRouteImporters) {
        const relativePath = relative(directory, changedFile);
        const isInsideDirectory = relativePath === "" ||
          (
            relativePath !== ".." &&
            !relativePath.startsWith(".." + sep) &&
            !isAbsolute(relativePath)
          );
        if (!isInsideDirectory) continue;

        for (const importer of importers) {
          const module = server.moduleGraph.getModuleById(importer);
          if (!module) continue;
          server.moduleGraph.invalidateModule(module);
          updatedModules.add(module);
        }
      }

      return updatedModules.size === modules.length ? undefined : [...updatedModules];
    },

    configureServer(server: ViteDevServer) {
      const hasSsrEntry = Boolean(serverEntryModuleUrl || appModuleUrl);
      if (!serverFunctionsEnabled && (ssrMode === false || !hasSsrEntry)) return;

      // Install after Vite's middleware so assets and module requests keep their
      // normal handling. The RPC endpoint is independent from page-level SSR.
      return () => {
        if (serverFunctionsEnabled) {
          let handlerPromise: Promise<(request: Request) => Promise<Response | null>> | undefined;

          const getHandler = (): Promise<(request: Request) => Promise<Response | null>> => {
            handlerPromise ??= (async () => {
              const [functionsModule, serverModule] = await Promise.all([
                server.ssrLoadModule(serverFunctionsServerModuleUrl ?? "@vynn-new/server-functions/server"),
                server.ssrLoadModule("@vynn-next/server")
              ]);

              const createHandler = functionsModule.createServerFunctionHandler;
              if (typeof createHandler !== "function") {
                throw new Error("[Vynn] The new server-function runtime is unavailable.");
              }

              const context = serverModule.serverFunctionContextAdapter;
              if (!context) {
                throw new Error("[Vynn] The VRE2 server-function context adapter is unavailable.");
              }

              const handlerFactory = createHandler as (options: Record<string, unknown>) =>
                (request: Request) => Promise<Response | null>;

              return handlerFactory({
                endpoint: resolvedServerFunctionsEndpoint,
                maxRequestBytes: serverFunctionsOptions.maxRequestBytes,
                allowedOrigins: serverFunctionsOptions.allowedOrigins,
                exposeErrors: serverFunctionsOptions.exposeErrors ?? true,
                development: true,
                resolveWithCaptures: true,
                context,
                resolve: async (id: string) => {
                  const reference = serverFunctionReferences.get(id);
                  if (!reference) return undefined;

                  const moduleExports = await server.ssrLoadModule(reference.moduleId);
                  const implementation = moduleExports[reference.exportName];
                  if (typeof implementation !== "function") {
                    throw new Error(
                      "[Vynn] The transformed server-function module did not export " +
                      reference.exportName + "."
                    );
                  }
                  return implementation as (...args: unknown[]) => unknown;
                }
              });
            })();

            return handlerPromise;
          };

          server.middlewares.use((incoming, outgoing, next) => {
            const pathname = new URL(incoming.url ?? "/", "http://localhost").pathname;
            if (pathname !== resolvedServerFunctionsEndpoint) {
              next();
              return;
            }

            void (async () => {
              const request = createRpcWebRequest(incoming);
              const handler = await getHandler();
              const response = await handler(request);
              if (!response) {
                next();
                return;
              }
              await writeRpcResponse(outgoing, response);
            })().catch((error: unknown) => {
              if (outgoing.destroyed || outgoing.writableEnded) return;
              if (outgoing.headersSent) {
                outgoing.destroy(error instanceof Error ? error : new Error(String(error)));
                return;
              }
              const viteError = error instanceof Error ? error : new Error(String(error));
              server.ssrFixStacktrace(viteError);
              next(viteError);
            });
          });
        }

        if (ssrMode === false || !hasSsrEntry) return;

        server.middlewares.use((request, response, next) => {
          if (!shouldHandleSSRDocumentRequest(request, resolvedServerFunctionsEndpoint)) {
            next();
            return;
          }

          void (async () => {
            const requestUrl = request.url ?? "/";
            const template = await readFile(resolve(root, "index.html"), "utf8");
            const transformedHtml = await server.transformIndexHtml(requestUrl, template);
            const document = replaceClientEntry(transformedHtml, clientEntryModuleUrl);
            const { prefix, suffix } = splitAtAppContainer(document);
            const webRequest = createWebRequest(request);
            let rendered: ServerRenderResult;
            if (serverEntryModuleUrl) {
              const serverEntry = await server.ssrLoadModule(serverEntryModuleUrl);
              const render = serverEntry.render;
              if (typeof render !== "function") {
                throw new TypeError(
                  "[Vynn] The server entry must export a render(request, mode) function."
                );
              }
              rendered = await render(webRequest, ssrMode) as ServerRenderResult;
            } else {
              const appModule = await server.ssrLoadModule(appModuleUrl!);
              const App = appModule.default;
              if (typeof App !== "function") {
                throw new TypeError(
                  "[Vynn] The root component must be the default export of src/App.tsx."
                );
              }

              const runtime = await server.ssrLoadModule(
                options.serverRuntimeModule ?? "@vynn-next/server"
              ) as ServerRuntime;

              if (ssrMode === "string") {
                rendered = await runtime.renderToServer(() => App(), "string", webRequest);
              } else {
                rendered = runtime.renderToServer(() => App(), "stream", webRequest);
              }
            }

            if (rendered.ready) await rendered.ready;
            applySSRResponseMetadata(response, rendered.response);

            const responseStatus = rendered.response?.status ?? 200;
            const redirectLocation = rendered.response?.headers.get("location");
            if (responseStatus >= 300 && responseStatus < 400 && redirectLocation) {
              if (typeof rendered.body !== "string") await rendered.body.cancel();
              response.end();
              return;
            }

            if (request.method === "HEAD") {
              if (typeof rendered.body !== "string") await rendered.body.cancel();
              response.end();
              return;
            }

            if (typeof rendered.body === "string") {
              response.end(prefix + rendered.body + suffix);
              return;
            }

            response.write(prefix);
            response.flushHeaders();
            await writeStream(response, rendered.body, suffix);
          })().catch((error: unknown) => {
            if (response.destroyed || response.writableEnded) return;
            const viteError = error instanceof Error ? error : new Error(String(error));
            console.error("[Vynn] SSR document request failed:", viteError);
            if (response.headersSent) {
              response.destroy(viteError);
              return;
            }
            server.ssrFixStacktrace(viteError);
            next(viteError);
          });
        });
      };
    }
  };
}

export default vynn;