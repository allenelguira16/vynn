/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { withHydration } from "../src/client/hydration-runtime";
import { $text } from "../src/render/text";
import { SSR_TEXT } from "../src/server/nodes";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("text node creation", () => {
  it("creates a new text node on the client outside hydration", () => {
    const result = $text("client text");
    expect(result).toBeInstanceOf(Text);
    expect((result as Text).data).toBe("client text");
  });

  it("claims and synchronizes an existing text node during hydration", () => {
    const host = document.createElement("div");
    host.textContent = "server text";
    const existing = host.firstChild;

    const result = withHydration(host, () => $text("client text"));

    expect(result).toBe(existing);
    expect((result as Text).data).toBe("client text");
  });

  it("falls back to a new text node when hydration has no matching text", () => {
    const host = document.createElement("div");
    const result = withHydration(host, () => $text("new text"));

    expect(result).toBeInstanceOf(Text);
    expect((result as Text).data).toBe("new text");
  });

  it("creates a server text node while rendering on the server", () => {
    vi.stubEnv("SSR", true);
    const result = $text("server text");

    expect(result).toBeInstanceOf(SSR_TEXT);
    expect((result as unknown as SSR_TEXT).value).toBe("server text");
  });
});
