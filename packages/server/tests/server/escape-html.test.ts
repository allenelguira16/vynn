import { describe, expect, it } from "vitest";

import { escapeHtml } from "../../src/server/escape-html";

describe("utils/escape-html.ts", () => {
  it("escapes every HTML-sensitive character", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("converts non-string values before escaping", () => {
    expect(escapeHtml(42)).toBe("42");
    expect(escapeHtml(null)).toBe("null");
    expect(escapeHtml({ value: "a&b" })).toBe("[object Object]");
  });

  it("leaves ordinary text unchanged", () => {
    expect(escapeHtml("Vynn is ready.")).toBe("Vynn is ready.");
  });
});
