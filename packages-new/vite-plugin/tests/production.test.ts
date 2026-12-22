import { describe, expect, it } from "vitest";
import { createProductionSSRHandlerCode } from "../src/production.js";

describe("VRE2 production SSR handler generation", () => {
  const baseOptions = {
    serverEntryModuleUrl: "/project/src/entry-server.tsx",
    serverRuntimeModule: "@vynn-next/server",
    endpoint: "/mounted/__vynn/server-function",
    mode: "stream" as const,
    prefix: "<!doctype html><html><body><div id=\"app\">",
    suffix: "</div></body></html>"
  };

  it("emits a host-neutral Fetch handler around the server entry", () => {
    const code = createProductionSSRHandlerCode(baseOptions);

    expect(code).toContain('import * as __vynnServerEntry from "/project/src/entry-server.tsx"');
    expect(code).toContain("export async function handleRequest(request)");
    expect(code).toContain("export default { fetch: handleRequest }");
    expect(code).toContain("__vynnDocumentPrefix");
    expect(code).toContain("__vynnDocumentSuffix");
    expect(code).toContain("return new Response(__vynnDocumentBody(rendered.body), { status, headers })");
    expect(code).not.toContain("createServerFunctionHandler");
  });

  it("includes the production RPC handler when server functions are enabled", () => {
    const code = createProductionSSRHandlerCode({
      ...baseOptions,
      serverFunctions: true,
      serverFunctionsModule: "/project/node_modules/@vynn-new/server-functions/server.js",
      serverFunctionReferences: [{
        id: "vynn_0123456789abcdefabcd",
        moduleId: "/project/src/actions.ts",
        exportName: "__vynn_server_fn_0123456789abcdefabcd"
      }]
    });

    expect(code).toContain('import * as __vynnServerFunctions0 from "/project/src/actions.ts"');
    expect(code).toContain('case "vynn_0123456789abcdefabcd": return __vynnServerFunctions0["__vynn_server_fn_0123456789abcdefabcd"]');
    expect(code).toContain("resolve: __vynnResolveServerFunction");
    expect(code).toContain('import { createServerFunctionHandler }');
    expect(code).toContain('import { serverFunctionContextAdapter }');
    expect(code).toContain("const __vynnServerFunctionHandler = createServerFunctionHandler");
    expect(code).toContain('if (url.pathname === "/mounted/__vynn/server-function")');
    expect(code).toContain("const rpcResponse = await __vynnServerFunctionHandler(request)");
  });

  it("uses the root App entry when no explicit server entry is configured", () => {
    const code = createProductionSSRHandlerCode({
      ...baseOptions,
      serverEntryModuleUrl: null,
      appModuleUrl: "/project/src/App.tsx"
    });

    expect(code).toContain('import App from "/project/src/App.tsx"');
    expect(code).toContain("renderToServer(() => App({ url: url.pathname + url.search + url.hash })");
  });
});
