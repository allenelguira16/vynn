import { describe, expect, it } from "vitest";

import { injectSsrPreloadLinks } from "../../src/server/preload.inject-links";
import { renderSsrPreloadLinks } from "../../src/server/preload.render-preload-links";

describe("server preload links", () => {
  it("renders stylesheets before module preloads and removes duplicate assets", () => {
    const manifest = {
      "src/App.tsx": ["assets/app.js", "assets/app.css"],
      "src/Lazy.tsx": ["assets/lazy.css", "assets/lazy.js", "assets/app.js"],
    };

    const links = renderSsrPreloadLinks(
      ["src/App.tsx", "src/Lazy.tsx"],
      manifest,
      { base: "/client/" },
    );

    expect(links).toBe(
      '<link rel="stylesheet" href="/client/assets/app.css">' +
        '<link rel="stylesheet" href="/client/assets/lazy.css">' +
        '<link rel="modulepreload" crossorigin href="/client/assets/app.js">' +
        '<link rel="modulepreload" crossorigin href="/client/assets/lazy.js">',
    );
  });

  it("uses the shared exclude set across streamed chunks", () => {
    const manifest = {
      "src/App.tsx": ["assets/app.js", "assets/app.css"],
      "src/Lazy.tsx": ["assets/lazy.js", "assets/app.js"],
    };
    const exclude = new Set(["assets/app.css"]);

    const firstChunk = renderSsrPreloadLinks(["src/App.tsx"], manifest, { exclude });
    const secondChunk = renderSsrPreloadLinks(["src/Lazy.tsx"], manifest, { exclude });

    expect(firstChunk).toBe(
      '<link rel="modulepreload" crossorigin href="/assets/app.js">',
    );
    expect(secondChunk).toBe(
      '<link rel="modulepreload" crossorigin href="/assets/lazy.js">',
    );
    expect(exclude).toEqual(
      new Set(["assets/app.css", "assets/app.js", "assets/lazy.js"]),
    );
  });

  it("normalizes module IDs and emits Vite development URLs", () => {
    const links = renderSsrPreloadLinks(
      ["src\\main.tsx?import", "src/main.tsx", "/src/components/Card.tsx"],
      undefined,
      { dev: true },
    );

    expect(links).toBe(
      '<link rel="modulepreload" crossorigin href="/src/main.tsx">' +
        '<link rel="modulepreload" crossorigin href="/@fs/src/components/Card.tsx">',
    );
  });

  it("returns no links when there are no matching production assets", () => {
    expect(renderSsrPreloadLinks(["src/Missing.tsx"], {})).toBe("");
    expect(renderSsrPreloadLinks(["src/App.tsx"], null)).toBe("");
  });

  it("applies an optional CSP nonce to the streamed preload script", () => {
    const script = injectSsrPreloadLinks('<link rel="modulepreload" href="/app.js">', "preload-nonce");

    expect(script).toContain('<script nonce="preload-nonce">');
  });

  it("injects streamed links into the document head and escapes script markup", () => {
    expect(injectSsrPreloadLinks("")).toBe("");

    const script = injectSsrPreloadLinks('<link rel="modulepreload" href="/app.js">');

    expect(script).toContain("document.head.append");
    expect(script).toContain("\\u003clink");
    expect(script).toContain("document.currentScript.remove()");
    expect(script).not.toContain('<link rel="modulepreload"');
  });
});
