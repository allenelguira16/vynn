import { describe, expect, it } from "vitest";

import { assertSafeAttributeName } from "@vynn/render/internal/render/attribute-name";

describe("render/attribute-name.ts", () => {
  it.each([
    "id",
    "class",
    "data-testid",
    "aria-label",
    "viewBox",
    "xlink:href",
    "xml:lang",
    "xmlns:xlink",
    "_private",
  ])("allows the valid attribute name %s", (name) => {
    expect(() => assertSafeAttributeName(name)).not.toThrow();
  });

  it.each([
    "",
    "1data",
    "data label",
    "data/title",
    "value=",
    "data\nname",
  ])("rejects malformed attribute names", (name) => {
    expect(() => assertSafeAttributeName(name)).toThrow(
      "[Vynn] Invalid HTML/SVG attribute name",
    );
  });

  it.each(["onclick", "onerror", "ONLOAD", "OnMouseOver"])(
    "rejects inline event-handler attribute %s",
    (name) => {
      expect(() => assertSafeAttributeName(name)).toThrow(
        "Inline event-handler attributes are not supported",
      );
    },
  );
});
