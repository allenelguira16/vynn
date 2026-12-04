// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import {
  INTERNAL_RANGE_END_MARKER,
  INTERNAL_RANGE_START_MARKER,
  PORTAL_START_SSR_MARKER,
  RAW_HTML_SSR_ATTRIBUTE,
} from "../../src/const";
import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $staticTemplate } from "../../src/render/$template";

describe("client hydration marker scanning", () => {
  it("removes nested internal range delimiters while preserving enclosed nodes", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--" + INTERNAL_RANGE_START_MARKER + "--><span><!--" +
      INTERNAL_RANGE_START_MARKER + "-->kept<!--" +
      INTERNAL_RANGE_END_MARKER + "--></span><!--" +
      INTERNAL_RANGE_END_MARKER + "-->";

    const unmount = hydrateToDOM(() => null, root);

    expect(root.querySelector("span")?.textContent).toBe("kept");
    expect(root.querySelector("span")?.innerHTML).toBe("kept");
    expect(root.innerHTML).not.toContain(INTERNAL_RANGE_START_MARKER);
    expect(root.innerHTML).not.toContain(INTERNAL_RANGE_END_MARKER);

    unmount();
  });

  it("throws for an unclosed internal SSR range", () => {
    const root = document.createElement("main");
    root.innerHTML = "<!--" + INTERNAL_RANGE_START_MARKER + "--><span>content</span>";

    expect(() => hydrateToDOM(() => null, root)).toThrow(
      "Unclosed internal SSR range during hydration.",
    );
  });

  it("removes an unmatched internal range end marker and reports it", () => {
    const root = document.createElement("main");
    root.append(document.createComment(INTERNAL_RANGE_END_MARKER));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(() => null, root);

    expect(warn).toHaveBeenCalledWith("[vynn] Unmatched internal SSR range end marker.");
    expect(root.childNodes).toHaveLength(0);

    unmount();
  });

  it("throws for an unclosed Portal range", () => {
    const root = document.createElement("main");
    root.append(document.createComment(PORTAL_START_SSR_MARKER + ":orphan"));

    expect(() => hydrateToDOM(() => null, root)).toThrow(
      "Unclosed Portal range during hydration: orphan",
    );
  });

  it("keeps raw HTML descendants opaque while claiming their host element", () => {
    const root = document.createElement("main");
    root.innerHTML = "<div " + RAW_HTML_SSR_ATTRIBUTE + "><strong>Opaque server HTML</strong></div>";
    const serverRoot = root.firstElementChild;
    const createTemplate = $staticTemplate("<div></div>");

    const unmount = hydrateToDOM(createTemplate, root);

    expect(root.firstElementChild).toBe(serverRoot);
    expect(serverRoot?.hasAttribute(RAW_HTML_SSR_ATTRIBUTE)).toBe(false);
    expect(serverRoot?.innerHTML).toBe("<strong>Opaque server HTML</strong>");

    unmount();
  });

  it("replaces empty-text markers and removes text separators before static hydration", () => {
    const root = document.createElement("main");
    root.innerHTML = "<div>Before<!--/--><!--$0-->After</div>";
    const serverRoot = root.firstElementChild;
    const createTemplate = $staticTemplate("<div>Before<!--$0-->After</div>");

    const unmount = hydrateToDOM(createTemplate, root);

    expect(root.firstElementChild).toBe(serverRoot);
    expect(root.innerHTML).not.toContain("<!--/-->");
    expect(root.innerHTML).not.toContain("<!--$0-->");
    expect(serverRoot?.childNodes).toHaveLength(3);
    expect(serverRoot?.textContent).toBe("BeforeAfter");

    unmount();
  });

  it("warns for unmatched lazy and hydration-scope end markers", () => {
    const root = document.createElement("main");
    root.innerHTML = "<!--/l:missing--><!--vynn:scope:end:missing-->";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(() => null, root);

    expect(warn).toHaveBeenCalledWith(
      "[vynn] Unmatched lazy boundary end marker: /l:missing",
    );
    expect(warn).toHaveBeenCalledWith(
      "[vynn] Unmatched hydration scope end marker: vynn:scope:end:missing",
    );

    unmount();
  });
});
