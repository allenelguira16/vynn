import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createAuthoredServerEntry,
  createClientEntry,
  createDocumentServerEntry,
  createServerEntry,
  createSsrHandlerCode,
  readClientAssets,
  readSsrManifest,
} from "../../../src/plugins/app/documents.ts";

let root = "";

afterEach(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true });
    root = "";
  }
});

function createOutput(): string {
  root = mkdtempSync(join(process.cwd(), ".vynn-documents-"));
  return root;
}

function writeOutput(path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content, "utf8");
}

describe("generated Vynn entries", () => {
  it("uses hydrateToDom for an SSR client entry", () => {
    const code = createClientEntry("/project/src/App.tsx", "/project/src/_document.tsx", true);

    expect(code).toContain('import { hydrateToDom } from "@vynn/client"');
    expect(code).toContain('import * as documentModule from "/project/src/_document.tsx"');
    expect(code).toContain('Reflect.get(appModule, "default") ?? Reflect.get(appModule, "App")');
    expect(code).toContain('Reflect.get(documentModule, "default") ?? Reflect.get(documentModule, "Document")');
    expect(code).toContain("Document({ children: () => App(");
    expect(code).toContain("window.location.pathname + window.location.search + window.location.hash");
  });

  it("mounts only App into the server-rendered body for a client-only entry", () => {
    const code = createClientEntry("/project/src/App.tsx", "/project/src/_document.tsx", false);

    expect(code).toContain('import { renderToDom } from "@vynn/client"');
    expect(code).toContain('import * as documentModule from "/project/src/_document.tsx"');
    expect(code).toContain("void documentModule;");
    expect(code).toContain("renderToDom(() => App(");
    expect(code).toContain("document.body");
    expect(code).not.toContain("Document({ children:");
    expect(code).not.toContain("hydrateToDom");
  });

  it("renders only the document shell for a client-only server entry", () => {
    const code = createDocumentServerEntry("/project/src/_document.tsx", "string");

    expect(code).toContain('import { renderToServer } from "@vynn/server"');
    expect(code).toContain('renderToServer(() => Document({ children: null }), "string", request)');
    expect(code).not.toContain("appModule");
  });

  it("forwards the requested render mode through generated server entries", () => {
    const generated = createServerEntry("/project/src/App.tsx", "/project/src/_document.tsx", "string");
    const authored = createAuthoredServerEntry("/project/src/entry-server.ts", "stream");

    expect(generated).toContain('renderToServer(() => Document({ children: () => App({ url }) }), "string", request)');
    expect(authored).toContain('serverModule.render(url, "stream", request)');
  });

  it("validates the authored render export in generated code", () => {
    expect(createAuthoredServerEntry("/project/entry.ts")).toContain(
      "entry-server module must export render(url, mode, request?)",
    );
  });
});

describe("Vite build manifests", () => {
  it("reads the client SSR manifest", async () => {
    const output = createOutput();
    writeOutput(".vite/ssr-manifest.json", JSON.stringify({ "src/App.tsx": ["assets/App.js"] }));

    await expect(readSsrManifest(output)).resolves.toEqual({
      "src/App.tsx": ["assets/App.js"],
    });
  });

  it("explains how to fix a missing or invalid SSR manifest", async () => {
    const output = createOutput();

    await expect(readSsrManifest(output)).rejects.toThrow(
      "Ensure the client build enables build.ssrManifest",
    );
    writeOutput(".vite/ssr-manifest.json", "{");
    await expect(readSsrManifest(output)).rejects.toThrow("Original error:");
  });

  it("prefers the named client entry and its CSS", async () => {
    const output = createOutput();
    writeOutput(
      ".vite/manifest.json",
      JSON.stringify({
        "src/entry-client.ts": {
          file: "assets/client.js",
          name: "client",
          isEntry: true,
          css: ["assets/client.css"],
        },
        "src/other.ts": {
          file: "assets/other.js",
          isEntry: true,
          css: ["assets/other.css"],
        },
      }),
    );

    await expect(readClientAssets(output)).resolves.toEqual({
      file: "assets/client.js",
      css: ["assets/client.css"],
    });
  });

  it("falls back to a virtual client entry and finds standalone CSS assets", async () => {
    const output = createOutput();
    writeOutput(
      ".vite/manifest.json",
      JSON.stringify({
        "virtual:vynn/client-entry": {
          file: "assets/client.js",
          isEntry: true,
        },
        "assets/global.css": { file: "assets/global.css" },
        "src/theme.ts": { file: "assets/theme.js", css: ["assets/theme.css"] },
      }),
    );

    await expect(readClientAssets(output)).resolves.toEqual({
      file: "assets/client.js",
      css: ["assets/global.css", "assets/theme.css"],
    });
  });

  it("uses the first entry when no named or virtual client entry exists", async () => {
    const output = createOutput();
    writeOutput(
      ".vite/manifest.json",
      JSON.stringify({
        "src/first.ts": { file: "assets/first.js", isEntry: true, css: ["assets/app.css"] },
        "src/second.ts": { file: "assets/second.js", isEntry: true, css: ["assets/extra.css"] },
      }),
    );

    await expect(readClientAssets(output)).resolves.toEqual({
      file: "assets/first.js",
      css: ["assets/app.css"],
    });
  });

  it("discovers CSS files recursively when the manifest does not list stylesheets", async () => {
    const output = createOutput();
    writeOutput(".vite/manifest.json", JSON.stringify({ "src/client.ts": { file: "client.js", isEntry: true } }));
    writeOutput("assets/main.css", "body {}");
    writeOutput("assets/nested/theme.CSS", "main {}");
    writeOutput("assets/ignored.js", "export {};");

    await expect(readClientAssets(output)).resolves.toEqual({
      file: "client.js",
      css: ["assets/main.css", "assets/nested/theme.CSS"],
    });
  });

  it("reports malformed manifests and manifests without a client entry", async () => {
    const output = createOutput();
    writeOutput(".vite/manifest.json", "{");
    await expect(readClientAssets(output)).rejects.toThrow("Could not read the client manifest");

    writeOutput(".vite/manifest.json", JSON.stringify({ "src/other.ts": { file: "other.js" } }));
    await expect(readClientAssets(output)).rejects.toThrow("No client entry was found");
  });
});

describe("SSR handler module source", () => {
  it("only imports the optional features requested by the app", () => {
    const code = createSsrHandlerCode({
      clientEntryUrl: "/client.js",
      css: [],
      base: "/",
      dev: false,
      serverFunctions: false,
      ssrManifest: null,
    });

    expect(code).not.toContain('from "virtual:vynn/server-functions"');
    expect(code).not.toContain("createMiddlewareHandler");
    expect(code).toContain("export default { fetch(request)");
    expect(code).not.toContain("rendered.head");
  });

  it("injects the client entry into the head instead of after the body", () => {
    const code = createSsrHandlerCode({
      clientEntryUrl: "/client.js",
      css: [],
      base: "/",
      dev: false,
      serverFunctions: false,
      ssrManifest: null,
    });

    expect(code).toContain("wrapInternalRange(patchRuntime) + wrapInternalRange(clientEntry)");
    expect(code).toContain('emit("</body></html>");');
    expect(code).not.toContain('emit(wrapInternalRange(clientEntry) + "</body></html>")');
  });

  it("reads the SSR response status after the initial stream chunk is ready", () => {
    const code = createSsrHandlerCode({
      clientEntryUrl: "/client.js",
      css: [],
      base: "/",
      dev: false,
      serverFunctions: false,
      ssrManifest: null,
    });

    const initialChunk = code.indexOf("body = await peekStream(asReadableStream(rendered.body))");
    const responseHeaders = code.indexOf("const responseHeaders = new Headers(headers)");
    const responseStatus = code.indexOf("const responseStatus = rendered.response?.status ?? 200");

    expect(initialChunk).toBeLessThan(responseHeaders);
    expect(responseHeaders).toBeLessThan(responseStatus);
  });

  it("composes middleware and server functions when enabled", () => {
    const code = createSsrHandlerCode({
      clientEntryUrl: "/client.js",
      css: ["assets/app.css"],
      base: "/subpath",
      dev: true,
      serverFunctions: true,
      ssrManifest: { "src/App.tsx": ["assets/App.js"] },
      devCssLinks: [{ url: "/src/app.css", id: "/project/src/app.css" }],
      middlewareSpecifier: "/project/src/middleware.ts",
    });

    expect(code).toContain('from "virtual:vynn/server-functions"');
    expect(code).toContain('import middleware from "/project/src/middleware.ts"');
    expect(code).toContain("createMiddlewareHandler(middleware,");
    expect(code).toContain('const BASE = "/subpath"');
    expect(code).toContain('const CSS_ASSETS = ["assets/app.css"]');
    expect(code).toContain('const DEV_CSS_LINKS = [{"url":"/src/app.css","id":"/project/src/app.css"}]');
  });
});
