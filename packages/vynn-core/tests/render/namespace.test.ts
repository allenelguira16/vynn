import { describe, expect, it } from "vitest";

import {
  getChildDOMNamespace,
  getCurrentDOMNamespace,
  getElementNamespace,
  withDOMNamespaceTwo,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  withDOMNamespace,
} from "../../src/render/namespace";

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

  it("invokes list callbacks directly while preserving namespace switching", () => {
    const calls: Array<[string, number]> = [];
    const render = (tag: string, index: number) => {
      calls.push([getCurrentDOMNamespace(), index]);
      return tag + index;
    };

    expect(withDOMNamespaceTwo(HTML_NAMESPACE, render, "row-", 3)).toBe("row-3");
    expect(calls).toEqual([[HTML_NAMESPACE, 3]]);

    expect(
      withDOMNamespaceTwo(SVG_NAMESPACE, render, "circle-", 4),
    ).toBe("circle-4");
    expect(calls[1]).toEqual([SVG_NAMESPACE, 4]);
    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("restores the namespace when a two-argument render callback throws", () => {
    expect(() =>
      withDOMNamespaceTwo(
        SVG_NAMESPACE,
        () => {
          expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
          throw new Error("row render failed");
        },
        undefined,
        undefined,
      ),
    ).toThrow("row render failed");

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
