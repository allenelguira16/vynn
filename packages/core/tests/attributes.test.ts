/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "../src/life-cycle/owner";
import { $attr, setDOMAttributeValue } from "../src/render/attr";
import { SVG_NAMESPACE } from "../src/render/namespace";
import { createSSRNode, createSSRText } from "../src/server/nodes";
import { $state } from "../src/reactivity/state";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DOM attributes", () => {
  it("normalizes class and label aliases and reflects boolean properties", () => {
    const label = document.createElement("label");
    setDOMAttributeValue(label, "className", "field-label");
    setDOMAttributeValue(label, "htmlFor", "field");

    expect(label.getAttribute("class")).toBe("field-label");
    expect(label.getAttribute("for")).toBe("field");

    const input = document.createElement("input");
    setDOMAttributeValue(input, "checked", true);
    expect(input.hasAttribute("checked")).toBe(true);
    expect(input.checked).toBe(true);

    setDOMAttributeValue(input, "checked", false);
    expect(input.hasAttribute("checked")).toBe(false);
    expect(input.checked).toBe(false);
  });

  it("preserves false ARIA/data values and removes false ordinary attributes", () => {
    const element = document.createElement("div");

    setDOMAttributeValue(element, "aria-hidden", false);
    setDOMAttributeValue(element, "data-ready", false);
    setDOMAttributeValue(element, "title", false);

    expect(element.getAttribute("aria-hidden")).toBe("false");
    expect(element.getAttribute("data-ready")).toBe("false");
    expect(element.hasAttribute("title")).toBe(false);

    setDOMAttributeValue(element, "title", "hello");
    setDOMAttributeValue(element, "title", null);
    expect(element.hasAttribute("title")).toBe(false);
  });

  it("rejects unsafe URL schemes after removing control whitespace", () => {
    const anchor = document.createElement("a");

    setDOMAttributeValue(anchor, "href", "javascript:alert(1)");
    expect(anchor.hasAttribute("href")).toBe(false);

    setDOMAttributeValue(anchor, "href", "java\nscript:alert(1)");
    expect(anchor.hasAttribute("href")).toBe(false);

    setDOMAttributeValue(anchor, "href", "https://example.test/path");
    expect(anchor.getAttribute("href")).toBe("https://example.test/path");
  });

  it("serializes object styles and clears empty values", () => {
    const element = document.createElement("div");

    setDOMAttributeValue(element, "style", {
      backgroundColor: "red",
      cssFloat: "left",
      "--accent": " blue ",
      opacity: "",
      display: null
    });

    expect(element.style.backgroundColor).toBe("red");
    expect(element.style.cssFloat).toBe("left");
    expect(element.style.getPropertyValue("--accent")).toBe("blue");
    expect(element.style.opacity).toBe("");

    setDOMAttributeValue(element, "style", null);
    expect(element.getAttribute("style")).toBeNull();
  });

  it("supports function and object refs while ignoring children and key", () => {
    const element = document.createElement("div");
    let callbackValue: Element | null = null;
    const ref = { current: null as Element | null };

    setDOMAttributeValue(element, "ref", (node: Element) => { callbackValue = node; });
    setDOMAttributeValue(element, "children", "ignored");
    setDOMAttributeValue(element, "key", "ignored");

    expect(callbackValue).toBe(element);
    expect(element.hasAttribute("children")).toBe(false);
    expect(element.hasAttribute("key")).toBe(false);

    setDOMAttributeValue(element, "ref", ref);
    expect(ref.current).toBe(element);
  });

  it("rejects invalid attribute names", () => {
    expect(() => setDOMAttributeValue(document.createElement("div"), "bad name", "x"))
      .toThrow();
  });

  it("sets and removes raw HTML on client elements", () => {
    const element = document.createElement("div");

    setDOMAttributeValue(element, "html", "<strong>raw</strong>");
    expect(element.innerHTML).toBe("<strong>raw</strong>");

    setDOMAttributeValue(element, "html", null);
    expect(element.innerHTML).toBe("");
  });

  it("serializes server attributes, styles, URLs, booleans, and raw HTML", () => {
    vi.stubEnv("SSR", true);
    const element = createSSRNode("div");

    setDOMAttributeValue(element, "hidden", true);
    setDOMAttributeValue(element, "aria-hidden", false);
    setDOMAttributeValue(element, "style", { marginTop: "2px", "--gap": "4px" });
    setDOMAttributeValue(element, "href", "javascript:alert(1)");

    expect(element.attributes.hidden).toBe("");
    expect(element.attributes["aria-hidden"]).toBe("false");
    expect(element.attributes.style).toBe("margin-top:2px;--gap:4px");
    expect(element.attributes.href).toBeUndefined();

    setDOMAttributeValue(element, "hidden", false);
    expect(element.attributes.hidden).toBeUndefined();

    setDOMAttributeValue(element, "html", "<em>server raw</em>");
    expect(element.innerHTML).toBe("<em>server raw</em>");

    setDOMAttributeValue(element, "html", null);
    expect(element.innerHTML).toBeUndefined();

    const withChildren = createSSRNode("div");
    withChildren.appendChild(createSSRText("child"));
    expect(() => setDOMAttributeValue(withChildren, "html", "raw"))
      .toThrow(/both html and children/);
  });

  it("uses SVG attribute naming for namespaced elements", () => {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    setDOMAttributeValue(svg, "className", "icon");
    expect(svg.getAttribute("class")).toBe("icon");
  });

  it("reactively updates accessor attributes and disposes the effect", () => {
    const element = document.createElement("div");
    const title = $state("first");
    const dispose = createRoot(disposeRoot => {
      $attr(element, "title", () => title.value);
      return disposeRoot;
    });

    expect(element.getAttribute("title")).toBe("first");
    title.value = "second";
    expect(element.getAttribute("title")).toBe("second");

    dispose();
    title.value = "third";
    expect(element.getAttribute("title")).toBe("second");
  });

  it("evaluates server attribute accessors once without creating an effect", () => {
    vi.stubEnv("SSR", true);
    const element = createSSRNode("p");
    let calls = 0;

    const stop = $attr(element, "title", () => {
      calls++;
      return "server";
    });

    expect(calls).toBe(1);
    expect(element.attributes.title).toBe("server");
    stop();
    expect(calls).toBe(1);
  });
});
