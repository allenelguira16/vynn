import { describe, expect, it } from "vitest";
import {
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  getChildDOMNamespace,
  getCurrentDOMNamespace,
  getElementNamespace,
  withDOMNamespace
} from "../src/render/namespace";

describe("DOM namespace scopes", () => {
  it("defaults to HTML and restores the previous namespace", () => {
    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);

    const result = withDOMNamespace(SVG_NAMESPACE, () => {
      expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
      return "rendered";
    });

    expect(result).toBe("rendered");
    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("restores the namespace when the callback throws", () => {
    expect(() => withDOMNamespace(SVG_NAMESPACE, () => {
      throw new Error("namespace callback failed");
    })).toThrow("namespace callback failed");

    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("handles nested namespace transitions", () => {
    withDOMNamespace(SVG_NAMESPACE, () => {
      expect(getElementNamespace("circle")).toBe(SVG_NAMESPACE);

      withDOMNamespace(HTML_NAMESPACE, () => {
        expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
        expect(getElementNamespace("div")).toBe(HTML_NAMESPACE);
      });

      expect(getCurrentDOMNamespace()).toBe(SVG_NAMESPACE);
    });

    expect(getCurrentDOMNamespace()).toBe(HTML_NAMESPACE);
  });

  it("always creates an SVG namespace for an svg element", () => {
    expect(getElementNamespace("svg")).toBe(SVG_NAMESPACE);
    expect(withDOMNamespace(HTML_NAMESPACE, () => getElementNamespace("SVG"))).toBe(SVG_NAMESPACE);
  });

  it("switches foreignObject descendants back to HTML", () => {
    expect(getChildDOMNamespace(SVG_NAMESPACE, "foreignObject", "div")).toBe(HTML_NAMESPACE);
    expect(getChildDOMNamespace(SVG_NAMESPACE, "g", "circle")).toBe(SVG_NAMESPACE);
    expect(getChildDOMNamespace(SVG_NAMESPACE, "foreignObject", "svg")).toBe(SVG_NAMESPACE);
  });

  it("uses HTML when the parent namespace is missing", () => {
    expect(getChildDOMNamespace(null, "main", "span")).toBe(HTML_NAMESPACE);
    expect(getChildDOMNamespace(undefined, "main")).toBe(HTML_NAMESPACE);
  });

  it("avoids changing the active namespace when the requested namespace is current", () => {
    const callback = () => getCurrentDOMNamespace();
    expect(withDOMNamespace(HTML_NAMESPACE, callback)).toBe(HTML_NAMESPACE);
  });
});
