import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createAuthoredServerEntry,
  createClientEntry,
  createClientShell,
  createServerEntry,
  createSsrHandlerCode,
  escapeHtml,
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
  it("uses hydrateToDOM for an SSR client entry", () => {
    const code = createClientEntry("/project/src/App.tsx", "/project/src/_document.tsx", true);

    expect(code).toContain('import { hydrateToDOM } from "@vynn/client"');
    expect(code).toContain('import * as documentModule from "/project/src/_document.tsx"');
    expect(code).toContain('Reflect.get(appModule, "default") ?? Reflect.get(appModule, "App")');
    expect(code).toContain('Reflect.get(documentModule, "default") ?? Reflect.get(documentModule, "Document")');
    expect(code).toContain('import { $mount } from "@vynn/render"');
    expect(code).toContain("$mount(Document, { children: () => $mount(App,");
    expect(code).toContain("window.location.pathname + window.location.search + window.location.hash");
  });

  it("uses renderToDOM for a client-only entry", () => {
    const code = createClientEntry("/project/src/App.tsx", "/project/src/_document.tsx", false);

    expect(code).toContain('import { renderToDOM } from "@vynn/client"');
    expect(code).not.toContain("hydrateToDOM");
  });

  it("forwards the requested render mode through generated server entries", () => {
    const generated = createServerEntry("/project/src/App.tsx", "/project/src/_document.tsx", "string");
    const authored = createAuthoredServerEntry("/project/src/entry-server.ts", "stream");

    expect(generated).toContain('import { $mount } from "@vynn/render"');
    expect(generated).toContain('renderToServer(() => $mount(Document, { children: () => $mount(App, { url }) }), "string", request)');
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
        "virtual:@vynn/client-entry": {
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

describe("client document shell", () => {
  it("includes the Vite client in development", () => {
    const html = createClientShell({
      base: "/base/",
      clientEntryUrl: "/base/@id/entry",
      dev: true,
    });

    expect(html).toContain('src="/base/@vite/client"');
    expect(html).toContain('src="/base/@id/entry"');
    expect(html).not.toContain("stylesheet");
  });

  it("adds built stylesheet links and escapes their values", () => {
    const html = createClientShell({
      base: "https://cdn.example.com/assets/",
      clientEntryUrl: 'entry"&.js',
      css: ["styles/main.css"],
      dev: false,
    });

    expect(html).toContain('href="https://cdn.example.com/assets/styles/main.css"');
    expect(html).toContain('src="entry&quot;&amp;.js"');
    expect(html).not.toContain("@vite/client");
  });

  it("escapes HTML attribute characters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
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

  it("streams document chunks on demand instead of draining the SSR body", async () => {
    const code = createSsrHandlerCode({
      clientEntryUrl: "/client.js",
      css: [],
      base: "/",
      dev: false,
      serverFunctions: false,
      ssrManifest: null,
    });
    const start = code.indexOf("function withDocument(");
    const end = code.indexOf("async function handleRequestCore", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const createWithDocument = new Function(
      "CSS_ASSETS",
      "SSR_MANIFEST",
      "BASE",
      "IS_DEV",
      "CLIENT_ENTRY_URL",
      "renderSsrPreloadLinks",
      "injectSsrPreloadLinks",
      "escapeAttribute",
      "nonceAttribute",
      "wrapInternalRange",
      "createHeadAssets",
      code.slice(start, end) + "\nreturn withDocument;",
    ) as (...args: unknown[]) => (
      body: ReadableStream<Uint8Array>,
      devCssLinks: unknown[],
      moduleIds: string[],
      nonce?: string,
    ) => ReadableStream<Uint8Array>;

    const withDocument = createWithDocument(
      [],
      null,
      "/",
      false,
      "/client.js",
      () => "",
      (links: string) => links,
      (value: string) => value,
      () => "",
      (value: string) => value,
      () => "",
    );
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const chunks = [
      "<!doctype html><script>window.__vynnApplySsrPatch=function(){};</script><html><head><title>stream</title></head><body><!--f:0--><p>Loading profile</p><!--/f:0--> first body content",
      '<template data-patch="0"><p>Profile ready</p></template><script>window.__vynnApplySsrPatch(0);</script>',
      " second body chunk content",
      "</body></html>",
    ];
    let upstreamReads = 0;
    const upstream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          upstreamReads++;
          const chunk = chunks.shift();
          if (chunk === undefined) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(chunk));
        },
      },
      { highWaterMark: 0 },
    );

    const reader = withDocument(upstream, [], [], undefined).getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toContain("</head>");
    expect(decoder.decode(first.value)).toContain("Loading profile");
    expect(decoder.decode(first.value)).not.toContain("Profile ready");
    expect(upstreamReads).toBe(1);

    let html = decoder.decode(first.value);
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      html += decoder.decode(result.value);
    }

    expect(html).toContain("first body content");
    expect(html).toContain("Loading profile");
    expect(html).toContain("<!--f:0-->");
    expect(html).toContain("<!--/f:0-->");
    expect(html).toContain('<template data-patch="0"><p>Profile ready</p></template>');
    expect(html).toContain("window.__vynnApplySsrPatch(0)");
    expect(html).toContain("second body chunk content");
    expect(html).toContain('src="/client.js"');
    expect(html.endsWith("</body></html>")).toBe(true);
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
