// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $insert } from "@vynn/render";
import { $child, $claimTemplateAnchor, $finishTemplate, $sibling, $staticTemplate, $template, $templateTarget } from "@vynn/render";
import { $state } from "@vynn/reactivity";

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

  it("creates a standalone table row from one complete template", () => {
    const createRow = $template<HTMLTableRowElement>(
      "<tr><td>First</td><td>Second</td></tr>",
    );

    const first = createRow();
    const second = createRow();

    expect(first.localName).toBe("tr");
    expect(first.cells).toHaveLength(2);
    expect(first.cells[0]?.textContent).toBe("First");
    expect(first.cells[1]?.textContent).toBe("Second");
    expect(first).not.toBe(second);
    expect(first.cells[0]).not.toBe(second.cells[0]);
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

  it("resolves compiled target ids directly for each dynamic template instance", () => {
    const createCard = $template<HTMLDivElement>(
      "<div><span>Static</span><button>Click</button></div>",
      [[], [0], [1]],
    );

    const first = createCard();
    const firstRoot = $templateTarget(first, 0);
    const firstLabel = $templateTarget(first, 1);
    const firstButton = $templateTarget(first, 2);

    expect(firstRoot).toBe(first);
    expect(firstLabel).toBe(first.firstElementChild);
    expect(firstButton).toBe(first.lastElementChild);

    const second = createCard();
    expect($templateTarget(second, 1)).toBe(second.firstElementChild);
    expect($templateTarget(second, 1)).not.toBe(firstLabel);

    $finishTemplate(first);
    expect(() => $templateTarget(first, 1)).toThrow(
      "A compiled template target was requested after its target table was released",
    );

    $finishTemplate(second);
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

});
