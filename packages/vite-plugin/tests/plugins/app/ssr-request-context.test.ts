import { describe, expect, it } from "vitest";

import {
  createAuthoredServerEntry,
  createServerEntry,
  createSsrHandlerCode,
} from "../../../src/plugins/app/documents.ts";

describe("SSR request context integration", () => {
  it("forwards the request into generated renderToServer entries", () => {
    const entry = createServerEntry("/src/App.tsx", "stream");

    expect(entry).toContain("export function render(url, request)");
    expect(entry).toContain('renderToServer(() => App({ url }), "stream", request)');
  });

  it("passes the request to authored server entries", () => {
    const entry = createAuthoredServerEntry("/src/entry-server.ts", "string");

    expect(entry).toContain("render(url, request)");
    expect(entry).toContain('serverModule.render(url, "string", request)');
  });

  it("forwards SSR response metadata and keeps the request available to render", () => {
    const handler = createSsrHandlerCode({
      clientEntryUrl: "/src/client.ts",
      css: [],
      base: "/",
      dev: true,
      serverFunctions: true,
      ssrManifest: null,
    });

    expect(handler).toContain("render(url.pathname + url.search, request)");
    expect(handler).toContain("handleServerFunctionRequest(request)");
    expect(handler).toContain("rendered.response?.headers");
    expect(handler).toContain("rendered.response?.status ?? 200");
    expect(handler).toContain("rendered.response?.nonce");
    expect(handler).toContain("await devCssSource(rendered.modules)");
    expect(handler).toContain(
      "withDocument(body, resolvedDevCssLinks, rendered.modules, headHtml, nonce)",
    );

    const initialChunk = handler.indexOf(
      "body = await peekStream(asReadableStream(rendered.body))",
    );
    const resolveCss = handler.indexOf("await devCssSource(rendered.modules)");
    expect(initialChunk).toBeGreaterThan(-1);
    expect(resolveCss).toBeGreaterThan(initialChunk);
    expect(handler).toContain("nonceAttribute(nonce)");
    expect(handler).toContain("injectSsrPreloadLinks(links, nonce)");
    expect(handler).toContain("headers: responseHeaders");
  });

  it("uses Vite manifest assets and collected development styles", () => {
    const handler = createSsrHandlerCode({
      clientEntryUrl: "/src/client.ts",
      css: ["assets/app.css"],
      base: "/",
      dev: true,
      serverFunctions: false,
      ssrManifest: null,
      devCssLinks: [{ url: "/src/main.css", id: "/src/main.css" }],
    });

    expect(handler).toContain('const CSS_ASSETS = ["assets/app.css"];');
    expect(handler).toContain(
      'const DEV_CSS_LINKS = [{"url":"/src/main.css","id":"/src/main.css"}];',
    );
    expect(handler).toContain("renderDevCssLinks(DEV_CSS_LINKS)");
    expect(handler).not.toContain("?assets=client");
    expect(handler).not.toContain("?assets=ssr");
  });

});
