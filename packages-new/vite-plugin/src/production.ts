export type ProductionSSRHandlerOptions = {
  readonly serverEntryModuleUrl?: string | null;
  readonly appModuleUrl?: string | null;
  readonly serverRuntimeModule: string;
  readonly serverFunctions?: boolean;
  readonly serverFunctionsModule?: string;
  readonly serverFunctionReferences?: readonly {
    readonly id: string;
    readonly moduleId: string;
    readonly exportName: string;
  }[];
  readonly endpoint: string;
  readonly mode: "string" | "stream";
  readonly prefix: string;
  readonly suffix: string;
};

function quote(value: string): string {
  return JSON.stringify(value);
}

/**
 * Creates the host-neutral production Fetch entry for a VRE2 application.
 *
 * The client build owns index.html and all emitted browser assets. The SSR
 * build embeds that completed shell and imports the application's server
 * render entry, so deployment adapters only need to forward Web Requests.
 */
export function createProductionSSRHandlerCode(
  options: ProductionSSRHandlerOptions
): string {
  const imports: string[] = [];
  const render: string[] = [];

  if (options.serverEntryModuleUrl) {
    imports.push(
      "import * as __vynnServerEntry from " + quote(options.serverEntryModuleUrl) + ";"
    );
    render.push(
      'const __vynnRender = __vynnServerEntry.render;',
      'if (typeof __vynnRender !== "function") throw new TypeError("[Vynn] The server entry must export render(request, mode).");',
      "async function render(request) { return __vynnRender(request, " + quote(options.mode) + "); }"
    );
  } else if (options.appModuleUrl) {
    imports.push(
      "import App from " + quote(options.appModuleUrl) + ";",
      "import { renderToServer } from " + quote(options.serverRuntimeModule) + ";"
    );
    render.push(
      'if (typeof App !== "function") throw new TypeError("[Vynn] The root component must be the default export of src/App.tsx.");',
      "async function render(request) {",
      '  const url = new URL(request.url);',
      '  return renderToServer(() => App({ url: url.pathname + url.search + url.hash }), ' + quote(options.mode) + ', request);',
      "}"
    );
  } else {
    throw new Error("[Vynn] A production SSR handler requires a server entry or root component.");
  }

  const serverFunctionReferences = options.serverFunctions
    ? [...(options.serverFunctionReferences ?? [])].sort((left, right) =>
        left.id.localeCompare(right.id)
      )
    : [];
  const serverFunctionModules = [...new Set(
    serverFunctionReferences.map(reference => reference.moduleId)
  )].sort();
  const serverFunctionModuleNames = new Map(
    serverFunctionModules.map((moduleId, index) => [
      moduleId,
      "__vynnServerFunctions" + index
    ])
  );

  if (options.serverFunctions) {
    imports.push(
      "import { createServerFunctionHandler } from " +
        quote(options.serverFunctionsModule ?? "@vynn-new/server-functions/server") + ";",
      "import { serverFunctionContextAdapter } from " +
        quote(options.serverRuntimeModule) + ";",
      ...serverFunctionModules.map(moduleId =>
        "import * as " + serverFunctionModuleNames.get(moduleId) + " from " +
          quote(moduleId) + ";"
      )
    );
  }

  const serverFunctions = options.serverFunctions
    ? [
        "async function __vynnResolveServerFunction(id) {",
        "  switch (id) {",
        ...serverFunctionReferences.map(reference =>
          "    case " + quote(reference.id) + ": return " +
            serverFunctionModuleNames.get(reference.moduleId) + "[" +
            quote(reference.exportName) + "];"
        ),
        "    default: return undefined;",
        "  }",
        "}",
        "const __vynnServerFunctionHandler = createServerFunctionHandler({",
        "  endpoint: " + quote(options.endpoint) + ",",
        "  resolveWithCaptures: true,",
        "  resolve: __vynnResolveServerFunction,",
        "  context: serverFunctionContextAdapter,",
        "});"
      ]
    : [];

  return [
    ...imports,
    ...render,
    ...serverFunctions,
    "const __vynnDocumentPrefix = " + quote(options.prefix) + ";",
    "const __vynnDocumentSuffix = " + quote(options.suffix) + ";",
    "const __vynnEncoder = new TextEncoder();",
    "function __vynnDocumentBody(body) {",
    '  if (typeof body === "string") return __vynnDocumentPrefix + body + __vynnDocumentSuffix;',
    '  if (!body || typeof body.getReader !== "function") throw new TypeError("[Vynn] SSR render results must contain a string or ReadableStream body.");',
    "  const reader = body.getReader();",
    "  let phase = 0;",
    "  return new ReadableStream({",
    "    async pull(controller) {",
    "      if (phase === 0) { phase = 1; controller.enqueue(__vynnEncoder.encode(__vynnDocumentPrefix)); return; }",
    "      if (phase === 2) { controller.enqueue(__vynnEncoder.encode(__vynnDocumentSuffix)); controller.close(); return; }",
    "      try {",
    "        const next = await reader.read();",
    "        if (next.done) { phase = 2; controller.enqueue(__vynnEncoder.encode(__vynnDocumentSuffix)); controller.close(); return; }",
    "        controller.enqueue(next.value);",
    "      } catch (error) { controller.error(error); }",
    "    },",
    "    async cancel(reason) { await reader.cancel(reason); }",
    "  });",
    "}",
    "function __vynnResponseMetadata(metadata) {",
    "  const headers = new Headers(metadata?.headers);",
    '  if (!headers.has("content-type") && !(metadata?.status >= 300 && metadata?.status < 400 && headers.has("location"))) headers.set("content-type", "text/html; charset=utf-8");',
    '  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");',
    "  const cookies = [...(metadata?.cookies ?? [])];",
    "  const sourceHeaders = metadata?.headers;",
    '  if (sourceHeaders && typeof sourceHeaders.getSetCookie === "function") cookies.unshift(...sourceHeaders.getSetCookie());',
    '  if (cookies.length) { headers.delete("set-cookie"); for (const cookie of cookies) headers.append("set-cookie", cookie); }',
    "  return headers;",
    "}",
    "export async function handleRequest(request) {",
    "  const url = new URL(request.url);",
    ...(options.serverFunctions
      ? [
          "  if (url.pathname === " + quote(options.endpoint) + ") {",
          "    const rpcResponse = await __vynnServerFunctionHandler(request);",
          "    if (rpcResponse) return rpcResponse;",
          "  }"
        ]
      : []),
    '  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not Found", { status: 404 });',
    '  if (!(request.headers.get("accept") ?? "").includes("text/html")) return new Response("Not Found", { status: 404 });',
    "  const rendered = await render(request);",
    "  if (rendered?.ready) await rendered.ready;",
    "  const metadata = rendered?.response;",
    "  const status = metadata?.status ?? 200;",
    "  const headers = __vynnResponseMetadata(metadata);",
    '  const location = headers.get("location");',
    "  if (status >= 300 && status < 400 && location) {",
    '    if (typeof rendered.body !== "string") await rendered.body?.cancel?.();',
    "    return new Response(null, { status, headers });",
    "  }",
    '  if (request.method === "HEAD") {',
    '    if (typeof rendered.body !== "string") await rendered.body?.cancel?.();',
    "    return new Response(null, { status, headers });",
    "  }",
    "  return new Response(__vynnDocumentBody(rendered.body), { status, headers });",
    "}",
    "export default { fetch: handleRequest };",
    ""
  ].join("\n");
}
