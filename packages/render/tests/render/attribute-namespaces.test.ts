// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { setDOMAttributeValue } from "@vynn/render/internal/render/$attr";
import { SVG_NAMESPACE } from "@vynn/render/internal/render/namespace";

const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

describe("render/$attr.ts namespace handling", () => {
  it("maps SVG aliases and preserves the names required by SVG", () => {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");

    setDOMAttributeValue(svg, "viewBox", "0 0 24 24");
    setDOMAttributeValue(svg, "strokeWidth", 2);
    setDOMAttributeValue(svg, "className", "icon");

    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.getAttribute("stroke-width")).toBe("2");
    expect(svg.getAttribute("class")).toBe("icon");
    expect(svg.hasAttribute("strokeWidth")).toBe(false);
  });

  it("sets and removes XLink, XML, and XMLNS attributes by namespace", () => {
    const use = document.createElementNS(SVG_NAMESPACE, "use");

    setDOMAttributeValue(use, "xlinkHref", "#symbol");
    setDOMAttributeValue(use, "xmlLang", "en");
    setDOMAttributeValue(use, "xmlnsXlink", XLINK_NAMESPACE);

    expect(use.getAttributeNS(XLINK_NAMESPACE, "href")).toBe("#symbol");
    expect(use.getAttributeNS(XML_NAMESPACE, "lang")).toBe("en");
    expect(use.getAttributeNS(XMLNS_NAMESPACE, "xlink")).toBe(XLINK_NAMESPACE);

    setDOMAttributeValue(use, "xlinkHref", null);
    setDOMAttributeValue(use, "xmlLang", null);
    setDOMAttributeValue(use, "xmlnsXlink", null);

    expect(use.hasAttributeNS(XLINK_NAMESPACE, "href")).toBe(false);
    expect(use.hasAttributeNS(XML_NAMESPACE, "lang")).toBe(false);
    expect(use.hasAttributeNS(XMLNS_NAMESPACE, "xlink")).toBe(false);
  });

  it("keeps HTML boolean attributes and style values in their expected form", () => {
    const button = document.createElement("button");

    setDOMAttributeValue(button, "disabled", true);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("disabled")).toBe("");

    setDOMAttributeValue(button, "disabled", false);
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute("disabled")).toBe(false);

    setDOMAttributeValue(button, "style", {
      backgroundColor: "rebeccapurple",
      marginTop: "4px",
      opacity: "0.5",
    });

    expect(button.getAttribute("style")).toBe(
      "background-color:rebeccapurple;margin-top:4px;opacity:0.5",
    );
  });
});
