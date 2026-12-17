import { describe, expect, it } from "vitest";
import {
  injectSsrPreloadLinks,
  renderSsrPreloadLinks,
} from "../src";

describe("@vynn/server preload helpers", () => {
  it("renders only CSS and JavaScript assets for reached SSR modules", () => {
    const links = renderSsrPreloadLinks(
      ["src/routes/home.tsx"],
      { "src/routes/home.tsx": ["assets/home.css", "assets/home.js", "assets/font.woff2"] },
      { base: "/app/" },
    );

    expect(links).toBe(
      '<link rel="stylesheet" href="/app/assets/home.css">' +
      '<link rel="modulepreload" crossorigin href="/app/assets/home.js">',
    );
    expect(links).not.toContain("font.woff2");
  });

  it("deduplicates manifest assets across incremental stream chunks", () => {
    const exclude = new Set<string>();
    const manifest = {
      "src/a.tsx": ["assets/shared.css", "assets/a.js"],
      "src/b.tsx": ["assets/shared.css", "assets/b.js"],
    };

    const first = renderSsrPreloadLinks(["src/a.tsx"], manifest, { exclude });
    const second = renderSsrPreloadLinks(["src/a.tsx", "src/b.tsx"], manifest, { exclude });

    expect(first).toContain("assets/shared.css");
    expect(second).not.toContain("assets/shared.css");
    expect(second).toContain("assets/b.js");
  });

  it("uses Vite filesystem URLs in development", () => {
    const links = renderSsrPreloadLinks(
      ["/home/project/src/App.tsx"],
      null,
      { dev: true },
    );
    expect(links).toContain('href="/@fs/home/project/src/App.tsx"');
    expect(links).toContain('rel="modulepreload"');
  });

  it("injects streamed preload links into document.head with a nonce", () => {
    const script = injectSsrPreloadLinks('<link href="/assets/a.js">', "nonce-123");
    expect(script).toContain(' nonce="nonce-123"');
    expect(script).toContain("vynn:internal:start");
    expect(script).toContain("vynn:internal:end");
    expect(script).toContain("document.head.append");
  });

  it("does not emit a script for an empty link set", () => {
    expect(injectSsrPreloadLinks("")).toBe("");
  });
});
