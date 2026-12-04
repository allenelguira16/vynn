// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $state } from "../../src/reactivity/state";
import { $attr, hasRawHTMLContent, serializeStyleValue, setDOMAttributeValue } from "../../src/render/$attr";
import { createSSRNode, createSSRText } from "../../src/render/resolve-node";

describe("render/$attr.ts form controls and raw HTML", () => {
  it("keeps checked and selected properties in sync after user interaction", () => {
    const container = document.createElement("div");
    const checked = $state(true);
    const selected = $state(true);
    let checkbox!: HTMLInputElement;
    let option!: HTMLOptionElement;

    const unmount = renderToDOM(() => {
      const root = document.createElement("div");
      const select = document.createElement("select");

      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      option = document.createElement("option");
      option.value = "vynn";

      $attr(checkbox, "checked", () => checked.value);
      $attr(option, "selected", () => selected.value);

      select.append(option);
      root.append(checkbox, select);
      return root;
    }, container);

    expect(checkbox.checked).toBe(true);
    expect(option.selected).toBe(true);

    // Simulate the browser changing the live properties while the user
    // interacts with the controls. The next reactive update must win.
    checkbox.checked = false;
    option.selected = false;

    checked.value = false;
    selected.value = false;
    checked.value = true;
    selected.value = true;

    expect(checkbox.checked).toBe(true);
    expect(option.selected).toBe(true);
    expect(checkbox.hasAttribute("checked")).toBe(true);
    expect(option.hasAttribute("selected")).toBe(true);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("updates the live input value instead of only the value attribute", () => {
    const container = document.createElement("div");
    const value = $state("initial");
    let input!: HTMLInputElement;

    const unmount = renderToDOM(() => {
      input = document.createElement("input");
      $attr(input, "value", () => value.value);
      return input;
    }, container);

    expect(input.value).toBe("initial");

    input.value = "typed by the user";
    value.value = "updated by the app";

    expect(input.value).toBe("updated by the app");
    expect(input.getAttribute("value")).toBe("updated by the app");

    unmount();
  });

  it("synchronizes indeterminate, multiple, required, readOnly, and muted properties", () => {
    const container = document.createElement("div");
    const indeterminate = $state(true);
    const multiple = $state(true);
    const required = $state(true);
    const readOnly = $state(true);
    const muted = $state(true);

    let checkbox!: HTMLInputElement;
    let select!: HTMLSelectElement;
    let input!: HTMLInputElement;
    let video!: HTMLVideoElement;

    const unmount = renderToDOM(() => {
      const root = document.createElement("main");

      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      select = document.createElement("select");
      input = document.createElement("input");
      video = document.createElement("video");

      $attr(checkbox, "indeterminate", () => indeterminate.value);
      $attr(select, "multiple", () => multiple.value);
      $attr(input, "required", () => required.value);
      $attr(input, "readOnly", () => readOnly.value);
      $attr(video, "muted", () => muted.value);

      root.append(checkbox, select, input, video);
      return root;
    }, container);

    expect(checkbox.indeterminate).toBe(true);
    expect(select.multiple).toBe(true);
    expect(input.required).toBe(true);
    expect(input.readOnly).toBe(true);
    expect(video.muted).toBe(true);

    expect(checkbox.hasAttribute("indeterminate")).toBe(false);
    expect(select.hasAttribute("multiple")).toBe(true);
    expect(input.hasAttribute("required")).toBe(true);
    expect(input.hasAttribute("readonly")).toBe(true);
    expect(video.hasAttribute("muted")).toBe(true);

    indeterminate.value = false;
    multiple.value = false;
    required.value = false;
    readOnly.value = false;
    muted.value = false;

    expect(checkbox.indeterminate).toBe(false);
    expect(select.multiple).toBe(false);
    expect(input.required).toBe(false);
    expect(input.readOnly).toBe(false);
    expect(video.muted).toBe(false);

    expect(checkbox.hasAttribute("indeterminate")).toBe(false);
    expect(select.hasAttribute("multiple")).toBe(false);
    expect(input.hasAttribute("required")).toBe(false);
    expect(input.hasAttribute("readonly")).toBe(false);
    expect(video.hasAttribute("muted")).toBe(false);

    unmount();
  });


  it("rejects executable URL schemes in DOM attributes", () => {
    const anchor = document.createElement("a");
    const image = document.createElement("img");

    expect(() => setDOMAttributeValue(anchor, "href", "javascript:alert(1)")).toThrow(
      "[Vynn] Unsafe URL scheme",
    );
    expect(() => setDOMAttributeValue(anchor, "href", "java\nscript:alert(1)")).toThrow(
      "[Vynn] Unsafe URL scheme",
    );
    expect(() => setDOMAttributeValue(image, "src", "data:text/html,hello")).toThrow(
      "[Vynn] Unsafe URL scheme",
    );

    setDOMAttributeValue(anchor, "href", "https://example.com/");
    expect(anchor.getAttribute("href")).toBe("https://example.com/");
  });

  it("tracks raw HTML content and clears that state when the prop is removed", () => {
    const element = document.createElement("div");

    setDOMAttributeValue(element, "html", "<strong>First</strong>");

    expect(element.innerHTML).toBe("<strong>First</strong>");
    expect(hasRawHTMLContent(element)).toBe(true);

    setDOMAttributeValue(element, "html", "<em>Second</em>");

    expect(element.innerHTML).toBe("<em>Second</em>");
    expect(hasRawHTMLContent(element)).toBe(true);

    setDOMAttributeValue(element, "html", null);

    expect(element.childNodes).toHaveLength(0);
    expect(hasRawHTMLContent(element)).toBe(false);
  });

  it("rejects raw HTML when ordinary children are already present", () => {
    const element = document.createElement("div");
    element.append(document.createElement("span"));

    expect(() => setDOMAttributeValue(element, "html", "<b>content</b>")).toThrow(
      "An element cannot have both the html prop and children.",
    );
  });

  it("serializes primitive, null, vendor-prefixed, and custom style values", () => {
    expect(serializeStyleValue(null)).toBe("");
    expect(serializeStyleValue("color:red")).toBe("color:red");
    expect(serializeStyleValue(12)).toBe("12");
    expect(serializeStyleValue({
      cssFloat: " left ",
      msTransition: " all ",
      "--brand": " blue ",
      marginTop: "",
      color: null,
    } as never)).toBe("float:left;-ms-transition:all;--brand:blue");
  });

  it("removes nullable values and preserves non-boolean values for boolean-named attributes", () => {
    const button = document.createElement("button");

    setDOMAttributeValue(button, "title", "Vynn");
    expect(button.getAttribute("title")).toBe("Vynn");

    setDOMAttributeValue(button, "title", null);
    expect(button.hasAttribute("title")).toBe(false);

    setDOMAttributeValue(button, "disabled", "false");
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("disabled")).toBe("false");

    setDOMAttributeValue(button, "disabled", true);
    expect(button.disabled).toBe(true);

    setDOMAttributeValue(button, "disabled", false);
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute("disabled")).toBe(false);
  });

  it("updates property-only fields without reflecting a misleading attribute", () => {
    const input = document.createElement("input");

    setDOMAttributeValue(input, "indeterminate", true);
    expect(input.indeterminate).toBe(true);
    expect(input.hasAttribute("indeterminate")).toBe(false);

    setDOMAttributeValue(input, "indeterminate", null);
    expect(input.indeterminate).toBe(false);
    expect(input.hasAttribute("indeterminate")).toBe(false);

    setDOMAttributeValue(input, "value", "value");
    setDOMAttributeValue(input, "value", null);
    expect(input.getAttribute("value")).toBe(null);
  });

  it("sets and removes plain attributes on SVG nodes without HTML property coercion", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");

    setDOMAttributeValue(svg, "disabled", true);
    expect(svg.getAttribute("disabled")).toBe("true");

    setDOMAttributeValue(svg, "disabled", null);
    expect(svg.hasAttribute("disabled")).toBe(false);
  });


  it("serializes HTML boolean attributes without mangling enumerated and string-valued forms", () => {
    const anchor = document.createElement("a");
    const input = document.createElement("input");
    const iframe = document.createElement("iframe");
    const video = document.createElement("video");
    const template = document.createElement("template");
    const region = document.createElement("div");

    setDOMAttributeValue(anchor, "download", true);
    expect(anchor.hasAttribute("download")).toBe(true);
    expect(anchor.getAttribute("download")).toBe("");

    setDOMAttributeValue(anchor, "download", false);
    expect(anchor.hasAttribute("download")).toBe(false);

    setDOMAttributeValue(anchor, "download", "report.csv");
    expect(anchor.getAttribute("download")).toBe("report.csv");

    setDOMAttributeValue(input, "alpha", true);
    expect(input.hasAttribute("alpha")).toBe(true);

    setDOMAttributeValue(input, "capture", true);
    expect(input.getAttribute("capture")).toBe("");

    setDOMAttributeValue(input, "capture", "environment");
    expect(input.getAttribute("capture")).toBe("environment");

    setDOMAttributeValue(iframe, "credentialless", true);
    expect(iframe.hasAttribute("credentialless")).toBe(true);
    setDOMAttributeValue(iframe, "credentialless", false);
    expect(iframe.hasAttribute("credentialless")).toBe(false);

    setDOMAttributeValue(video, "disablepictureinpicture", true);
    setDOMAttributeValue(video, "disableremoteplayback", true);
    expect(video.hasAttribute("disablepictureinpicture")).toBe(true);
    expect(video.hasAttribute("disableremoteplayback")).toBe(true);

    setDOMAttributeValue(template, "shadowrootclonable", true);
    setDOMAttributeValue(template, "shadowrootcustomelementregistry", true);
    setDOMAttributeValue(template, "shadowrootdelegatesfocus", true);
    setDOMAttributeValue(template, "shadowrootserializable", true);
    expect(template.getAttribute("shadowrootclonable")).toBe("");
    expect(template.getAttribute("shadowrootcustomelementregistry")).toBe("");
    expect(template.getAttribute("shadowrootdelegatesfocus")).toBe("");
    expect(template.getAttribute("shadowrootserializable")).toBe("");

    setDOMAttributeValue(region, "containertimingignore", true);
    setDOMAttributeValue(region, "customelementregistry", true);
    setDOMAttributeValue(region, "headingreset", true);
    expect(region.hasAttribute("containertimingignore")).toBe(true);
    expect(region.hasAttribute("customelementregistry")).toBe(true);
    expect(region.hasAttribute("headingreset")).toBe(true);

    setDOMAttributeValue(region, "writingsuggestions", "false");
    expect(region.getAttribute("writingsuggestions")).toBe("false");
  });


  it("serializes server-rendered HTML, aliases, styles, and boolean attributes", () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", true);

    try {
      const label = createSSRNode("label");
      $attr(label as unknown as Element, "className", "field");
      $attr(label as unknown as Element, "htmlFor", "email");
      $attr(label as unknown as Element, "title", () => "Dynamic title");
      $attr(label as unknown as Element, "style", {
        cssFloat: "left",
        marginTop: "4px",
      } as never);

      setDOMAttributeValue(label as unknown as Element, "disabled", true);
      setDOMAttributeValue(label as unknown as Element, "required", false);
      setDOMAttributeValue(label as unknown as Element, "indeterminate", true);
      setDOMAttributeValue(label as unknown as Element, "title", null);

      expect(label.attributes).toEqual({
        class: "field",
        for: "email",
        style: "float:left;margin-top:4px",
        disabled: "",
      });
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("sets, removes, and rejects server-rendered raw HTML", () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", true);

    try {
      const element = createSSRNode("div");
      setDOMAttributeValue(element as unknown as Element, "html", "<strong>Raw</strong>");
      expect(element.innerHTML).toBe("<strong>Raw</strong>");

      setDOMAttributeValue(element as unknown as Element, "html", null);
      expect(element.innerHTML).toBeUndefined();

      const elementWithChildren = createSSRNode("div");
      elementWithChildren.appendChild(createSSRText("Existing child"));

      expect(() =>
        setDOMAttributeValue(
          elementWithChildren as unknown as Element,
          "html",
          "<strong>Conflicting</strong>",
        ),
      ).toThrow("An element cannot have both the html prop and children.");
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("does not rewrite raw HTML when the same value is assigned again", () => {
    const element = document.createElement("div");

    setDOMAttributeValue(element, "html", "<strong>same</strong>");
    const initialChild = element.firstChild;

    setDOMAttributeValue(element, "html", "<strong>same</strong>");

    expect(element.firstChild).toBe(initialChild);
    expect(hasRawHTMLContent(element)).toBe(true);
  });

});
