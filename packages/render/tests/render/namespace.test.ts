import { describe, expect, it } from "vitest";

import {
  getChildDOMNamespace,
  getCurrentDOMNamespace,
  getElementNamespace,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  withDOMNamespace,
  withDOMNamespaceArgs,
} from "@vynn/render";

describe("render/namespace.ts", () => {
  it("enters SVG for an svg root and inherits it for descendants", () => {
    expect(getElementNamespace("svg")).toBe(SVG_NAMESPACE);
    expect(getElementNamespace("div")).toBe(HTML_NAMESPACE);

    withDOMNamespace(SVG_NAMESPACE, () => {
      expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
      expect(getElementNamespace("circle")).toBe(SVG_NAMESPACE);
      expect(getChildDOMNamespace(SVG_NAMESPACE, "svg", "circle")).toBe(SVG_NAMESPACE);
    });

    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("switches foreignObject children back to HTML and permits nested SVG", () => {
    expect(getChildDOMNamespace(SVG_NAMESPACE, "foreignObject", "div")).toBe(
      HTML_NAMESPACE,
    );
    expect(getChildDOMNamespace(SVG_NAMESPACE, "foreignObject", "svg")).toBe(
      SVG_NAMESPACE,
    );
    expect(getChildDOMNamespace(HTML_NAMESPACE, "div", "svg")).toBe(SVG_NAMESPACE);
  });

  it("passes row arguments without a wrapper and restores namespace after errors", () => {
    const callback = (tag: string, value: number) => {
      expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
      return tag + value;
    };

    expect(
      withDOMNamespaceArgs(SVG_NAMESPACE, callback, "circle", 7),
    ).toBe("circle7");
    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);

    expect(() =>
      withDOMNamespaceArgs(
        SVG_NAMESPACE,
        () => {
          expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
          throw new Error("row render failed");
        },
        "circle",
        8,
      ),
    ).toThrow("row render failed");

    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("restores the parent namespace when nested rendering throws", () => {
    expect(() =>
      withDOMNamespace(SVG_NAMESPACE, () => {
        expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);

        withDOMNamespace(HTML_NAMESPACE, () => {
          expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
          throw new Error("render failed");
        });
      }),
    ).toThrow("render failed");

    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });
});
