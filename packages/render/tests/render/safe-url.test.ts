import { describe, expect, it } from "vitest";

import { assertSafeURLAttribute } from "@vynn/render/internal/render/safe-url";

describe("render/safe-url.ts", () => {
  it.each([
    ["href", "/users/1", "a"],
    ["href", "#section", "a"],
    ["href", "https://example.com/path", "a"],
    ["href", "mailto:user@example.com", "a"],
    ["href", "tel:+15551234567", "a"],
    ["src", "https://cdn.example.com/image.png", "img"],
    ["src", "blob:https://app.example.com/id", "img"],
    ["src", "data:image/png;base64,AAAA", "img"],
    ["poster", "data:image/webp;base64,AAAA", "video"],
  ])("allows safe %s values", (name, value, element) => {
    expect(() => assertSafeURLAttribute(name, value, element)).not.toThrow();
  });

  it.each([
    ["href", "javascript:alert(1)", "a"],
    ["href", "java\nscript:alert(1)", "a"],
    ["href", "  vbscript:msgbox(1)", "a"],
    ["src", "data:text/html,<script>alert(1)</script>", "iframe"],
    ["href", "blob:https://app.example.com/id", "a"],
    ["src", "blob:https://app.example.com/id", "iframe"],
    ["src", "data:image/svg+xml,<svg onload=alert(1)>", "img"],
    ["action", "file:///etc/passwd", "form"],
    ["formaction", "ftp://example.com/submit", "button"],
    ["srcset", "javascript:alert(1) 1x", "img"],
    ["srcset", "data:text/html,hello 1x", "img"],
  ])("rejects unsafe %s values", (name, value, element) => {
    expect(() => assertSafeURLAttribute(name, value, element)).toThrow(
      "[Vynn] Unsafe URL scheme",
    );
  });

  it("does not apply URL policy to ordinary text attributes", () => {
    expect(() => assertSafeURLAttribute("title", "javascript: is just text")).not.toThrow();
  });
});
