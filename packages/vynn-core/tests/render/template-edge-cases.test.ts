import { afterEach, describe, expect, it, vi } from "vitest";

import { $child, $sibling, $staticTemplate, $template } from "../../src/render/$template";
import { SSR_COMMENT, SSR_ELEMENT, SSR_TEXT } from "../../src/render/resolve-node";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("render template edge cases", () => {
  it("parses SSR attributes, void elements, empty-text markers, and dynamic anchors", () => {
    vi.stubEnv("SSR", true);

    const createTemplate = $template(
      '<div title="&quot;&gt;&lt;&amp;"><input disabled="true"><!--$vslot--><!--$0-->Tail</div>',
    );
    const root = createTemplate() as unknown as SSR_ELEMENT;

    expect(root.attributes.title).toBe('"><&');
    expect(root.children).toHaveLength(4);
    expect(root.children[0]).toBeInstanceOf(SSR_ELEMENT);
    expect((root.children[0] as SSR_ELEMENT).type).toBe("input");
    expect((root.children[0] as SSR_ELEMENT).attributes.disabled).toBe("true");
    expect(root.children[1]).toBeInstanceOf(SSR_COMMENT);
    expect((root.children[1] as SSR_COMMENT).value).toBe("$vslot");
    expect(root.children[2]).toBeInstanceOf(SSR_TEXT);
    expect((root.children[2] as SSR_TEXT).value).toBe("");
    expect((root.children[3] as SSR_TEXT).value).toBe("Tail");
  });

  it.each([
    ["<div><!--", "Invalid comment in a compiled template."],
    ["<div><!--unknown--></div>", "Unsupported comment in a compiled template."],
    ["<div><span", "Invalid tag in a compiled template."],
    ["<>", "Invalid element in a compiled template."],
    ["</div>", "Unexpected closing tag in a compiled template."],
    ["<div>", "Unclosed element in a compiled template."],
    ["<div></div><span></span>", "A compiled template must contain exactly one root element."],
  ])("rejects malformed SSR template markup %s", (markup, message) => {
    vi.stubEnv("SSR", true);

    expect(() => $template(markup)()).toThrow(message);
  });

  it("builds SSR static templates with nested element and text nodes", () => {
    vi.stubEnv("SSR", true);

    const createTemplate = $staticTemplate(
      '<section id="shell"><span>Static</span></section>',
    );
    const root = createTemplate() as unknown as SSR_ELEMENT;

    expect(root).toBeInstanceOf(SSR_ELEMENT);
    expect(root.type).toBe("section");
    expect(root.attributes.id).toBe("shell");
    expect(root.children[0]).toBeInstanceOf(SSR_ELEMENT);
    expect((root.children[0] as SSR_ELEMENT).children[0]).toBeInstanceOf(SSR_TEXT);
    expect(((root.children[0] as SSR_ELEMENT).children[0] as SSR_TEXT).value).toBe("Static");
  });

  it("exposes authored SSR child and sibling order", () => {
    vi.stubEnv("SSR", true);

    const createTemplate = $template("<div><span>First</span><b>Second</b><i>Third</i></div>");
    const root = createTemplate() as unknown as SSR_ELEMENT;
    const first = $child(root) as unknown as SSR_ELEMENT;
    const second = $sibling(first) as unknown as SSR_ELEMENT;
    const third = $sibling(first, 2) as unknown as SSR_ELEMENT;

    expect(first.type).toBe("span");
    expect(second.type).toBe("b");
    expect(third.type).toBe("i");
    expect(() => $sibling(first, -1)).toThrow(RangeError);
    expect(() => $sibling(third)).toThrow("A compiled template sibling is missing");
  });

  it("uses direct factories for server-side empty and void roots", () => {
    vi.stubEnv("SSR", true);

    const empty = $template("<main></main>")() as unknown as SSR_ELEMENT;
    const input = $template("<input>")() as unknown as SSR_ELEMENT;

    expect(empty.type).toBe("main");
    expect(empty.children).toHaveLength(0);
    expect(input.type).toBe("input");
    expect(input.children).toHaveLength(0);
  });

  it("rejects templates without exactly one SSR root", () => {
    vi.stubEnv("SSR", true);

    expect(() => $template("")()).toThrow(
      "A compiled template must contain exactly one root element.",
    );
  });

  it("parses server document templates as an HTML root", () => {
    vi.stubEnv("SSR", true);

    const root = $template('<html lang="en"><head><title>Shell</title></head><body>App</body></html>')() as unknown as SSR_ELEMENT;

    expect(root.type).toBe("html");
    expect(root.attributes.lang).toBe("en");
    expect(root.children.map(child => child instanceof SSR_ELEMENT ? child.type : "text"))
      .toEqual(["head", "body"]);
  });
});
