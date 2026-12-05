// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $insert } from "../../src/render/$insert";
import { $child, $claimTemplateAnchor, $finishTemplate, $sibling, $staticTemplate, $template } from "../../src/render/$template";
import { $state } from "../../src/reactivity/state";
import type { JSX } from "../../src/types/jsx";

describe("render/$template.ts", () => {
  it("creates independent instances from a static template", () => {
    const createCard = $staticTemplate<HTMLDivElement>(
      '<div class="card"><span>Vynn</span></div>',
    );

    const first = createCard();
    const second = createCard();

    expect(first).not.toBe(second);
    expect(first.className).toBe("card");
    expect(first.querySelector("span")?.textContent).toBe("Vynn");
    expect(second.querySelector("span")?.textContent).toBe("Vynn");

    first.querySelector("span")!.textContent = "Changed";

    expect(second.querySelector("span")?.textContent).toBe("Vynn");
  });

  it("updates a dynamic template slot when its value changes", () => {
    const container = document.createElement("div");
    const label = $state("Save");
    const createButton = $template<HTMLButtonElement>(
      "<button><!--$vlabel--></button>",
    );
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = createButton();
      $insert(button, () => label.value, "label");
      return button;
    }, container);

    expect(button.textContent).toBe("Save");

    label.value = "Saving";
    expect(button.textContent).toBe("Saving");

    label.value = "Saved";
    expect(button.textContent).toBe("Saved");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("creates SVG templates in the SVG namespace", () => {
    const createIcon = $staticTemplate<SVGSVGElement>(
      '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle></svg>',
    );

    const first = createIcon();
    const second = createIcon();

    expect(first.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(first.firstElementChild?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(first).not.toBe(second);
    expect(first.getAttribute("viewBox")).toBe("0 0 24 24");
  });

  it("converts escaped slot markers inside text into comment anchors", () => {
    const createTemplate = $template<HTMLDivElement>(
      "<div>Before &lt;!--$vslot--&gt; After</div>",
    );
    const element = createTemplate();

    expect(element.childNodes).toHaveLength(3);
    expect(element.childNodes[0]?.textContent).toBe("Before ");
    expect(element.childNodes[1]).toBeInstanceOf(Comment);
    expect((element.childNodes[1] as Comment).data).toBe("$vslot");
    expect(element.childNodes[2]?.textContent).toBe(" After");
  });

  it("supports document templates and returns independent document roots", () => {
    const createDocument = $staticTemplate<HTMLHtmlElement>(
      '<html lang="en"><head><title>Vynn</title></head><body><main>Content</main></body></html>',
    );

    const first = createDocument();
    const second = createDocument();

    expect(first.tagName).toBe("HTML");
    expect(first.lang).toBe("en");
    expect(first.querySelector("title")?.textContent).toBe("Vynn");
    expect(first.querySelector("main")?.textContent).toBe("Content");
    expect(first).not.toBe(second);
    expect(first.querySelector("main")).not.toBe(second.querySelector("main"));
  });

  it("walks template children and siblings and reports missing nodes", () => {
    const createTemplate = $template<HTMLDivElement>(
      "<div><span>First</span><b>Second</b></div>",
    );
    const root = createTemplate();
    const first = $child(root) as Element;
    const second = $sibling(first) as Element;

    expect(first.localName).toBe("span");
    expect(second.localName).toBe("b");
    expect($sibling(first, 0)).toBe(first);
    expect(() => $sibling(first, -1)).toThrow(RangeError);
    expect(() => $sibling(second)).toThrow("A compiled template sibling is missing");
    expect(() => $child(document.createElement("div"))).toThrow(
      "A compiled template child is missing from the DOM.",
    );
  });

  it("finds a dynamic slot anchor in an ordinary client template", () => {
    const createTemplate = $template<HTMLDivElement>(
      "<div><span>Before</span><!--$v~slot--></div>",
    );
    const root = createTemplate();
    const span = $child(root) as Element;
    const anchor = $claimTemplateAnchor(root, "slot");

    expect(span.localName).toBe("span");
    expect(anchor).toBe(root.lastChild);
    expect(anchor).toBeInstanceOf(Comment);
    expect(() => $claimTemplateAnchor(root, "missing")).toThrow(
      "Missing dynamic child anchor",
    );
    $finishTemplate(root);
  });


  it("creates dynamic SVG templates with HTML content inside foreignObject", () => {
    const createSVG = $template<SVGSVGElement>(
      '<svg><foreignObject><div class="html-content">Inside</div><svg><circle cx="2"></circle></svg></foreignObject></svg>',
    );
    const svg = createSVG();
    const foreignObject = svg.firstElementChild as SVGForeignObjectElement;
    const html = foreignObject.firstElementChild as HTMLDivElement;
    const nestedSVG = foreignObject.lastElementChild as SVGSVGElement;

    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(foreignObject.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    expect(html.className).toBe("html-content");
    expect(nestedSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });


  it("uses direct element factories for empty and void dynamic templates", () => {
    const createEmpty = $template<HTMLDivElement>("<div></div>");
    const createInput = $template<HTMLInputElement>("<input>");

    const empty = createEmpty();
    const input = createInput();

    expect(empty.localName).toBe("div");
    expect(empty.childNodes).toHaveLength(0);
    expect(input.localName).toBe("input");
    expect(input.childNodes).toHaveLength(0);
  });

  it("throws when a dynamic template has no root element", () => {
    const createTemplate = $template("");

    expect(() => createTemplate()).toThrow(
      "A compiled template must contain exactly one root element.",
    );
  });

  it("uses direct element factories for empty and void static templates", () => {
    const createEmpty = $staticTemplate<HTMLDivElement>("<div></div>");
    const createImage = $staticTemplate<HTMLImageElement>("<img>");

    const empty = createEmpty();
    const image = createImage();

    expect(empty.localName).toBe("div");
    expect(empty.childNodes).toHaveLength(0);
    expect(image.localName).toBe("img");
    expect(image.childNodes).toHaveLength(0);
  });

  it("renders reactive slots inside a rootless template fragment", () => {
    const container = document.createElement("main");
    const label = $state("World");
    const createLayout = $template<DocumentFragment>(
      "<strong>Hello</strong><!--$v0-->!",
      true,
    );

    let fragment!: DocumentFragment;
    const unmount = renderToDOM(() => {
      fragment = createLayout();
      $insert(fragment, () => label.value, "0");
      $finishTemplate(fragment);
      return fragment;
    }, container);

    expect(container.querySelector("strong")?.textContent).toBe("Hello");
    expect(container.textContent).toBe("HelloWorld!");

    label.value = "Vynn";
    expect(container.textContent).toBe("HelloVynn!");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });


  it("updates a rootless slot after its previous child has been detached", () => {
    const container = document.createElement("main");
    const first = document.createElement("span");
    first.textContent = "First";
    const value = $state<JSX.Element>(first);
    const createLayout = $template<DocumentFragment>("<!--$vcontent-->", true);
    let fragment!: DocumentFragment;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      fragment = createLayout();
      anchor = $claimTemplateAnchor(fragment, "content") as Comment;
      $insert(fragment, () => value.value, "content");
      $finishTemplate(fragment);
      return fragment;
    }, container);

    expect(container.textContent).toBe("First");
    expect(first.parentNode).toBe(container);

    // Route-owner cleanup can detach old content before its parent slot reruns.
    first.remove();

    const next = document.createElement("strong");
    next.textContent = "Second";
    expect(() => {
      value.value = next;
    }).not.toThrow();

    expect(container.textContent).toBe("Second");
    expect([...container.childNodes]).toEqual([next, anchor]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });


});
