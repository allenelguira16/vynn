import { describe, expect, it } from "vitest";

import { $insert } from "../../src/render/$insert";
import {
  $child,
  $claimTemplateAnchor,
  $finishTemplate,
  $sibling,
  $staticTemplate,
  $template,
} from "../../src/render/$template";
import {
  SSR_COMMENT,
  SSR_ELEMENT,
  type SSR_NODE,
} from "../../src/render/resolve-node";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "../../src/types/jsx";

describe("server template factories", () => {
  it("serializes parsed static markup with decoded attributes and nested elements", async () => {
    const result = await renderToServer(() => {
      const createCard = $staticTemplate(
        '<section class="a &amp; b"><img src="/cover.png"/><p>Text &lt;Vynn&gt;</p></section>',
      );
      return createCard() as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<section class="a &amp; b"><img src="/cover.png"><p>Text &lt;Vynn&gt;</p></section>',
    );
  });

  it("builds dynamic SSR templates with text, empty-text markers, and slot anchors", async () => {
    const result = await renderToServer(() => {
      const createTemplate = $template(
        '<main class="page"><span>First</span><b>Second</b><!--$v~slot--><!--$vslabel--><!--$0--></main>',
      );
      const root = createTemplate() as unknown as SSR_ELEMENT;
      const first = $child(root) as unknown as SSR_ELEMENT;
      const second = $sibling(first as unknown as SSR_NODE) as unknown as SSR_ELEMENT;
      const slot = $claimTemplateAnchor(root, "slot");
      const labelStart = $claimTemplateAnchor(root, "start-label");

      expect(first.type).toBe("span");
      expect(second.type).toBe("b");
      expect(slot).toBe(root.children[2]);
      expect(slot).toBeInstanceOf(SSR_COMMENT);
      expect(labelStart).toBe(root.children[3]);

      $finishTemplate(root);
      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<main class="page"><span>First</span><b>Second</b><!--$v~slot--><!--$vslabel--><!--$0--></main>',
    );
  });

  it("preserves empty text markers inside a coalesced SSR text run", async () => {
    const result = await renderToServer(() => {
      const root = $template("<p><!--$vtext--></p>")() as unknown as SSR_ELEMENT;
      $insert(root as unknown as Element, () => ["", false], "text");
      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<p><!--$0--><!--$vtext--></p>");
  });

  it("coalesces adjacent text children into one SSR text node", async () => {
    const result = await renderToServer(() => {
      const root = $template("<p><!--$vtext--></p>")() as unknown as SSR_ELEMENT;
      $insert(root as unknown as Element, () => ["Hello ", "server", "!"], "text");
      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<p>Hello server!<!--$vtext--></p>");
  });

  it("creates independent dynamic template nodes for repeated SSR instances", async () => {
    const result = await renderToServer(() => {
      const createTemplate = $template(
        '<main><span>First</span><!--$v~slot--></main>',
      );
      const first = createTemplate() as unknown as SSR_ELEMENT;
      const second = createTemplate() as unknown as SSR_ELEMENT;

      expect(first).not.toBe(second);

      const firstChild = $child(first) as unknown as SSR_ELEMENT;
      const secondChild = $child(second) as unknown as SSR_ELEMENT;
      expect(firstChild).not.toBe(secondChild);
      expect(firstChild.type).toBe("span");
      expect(secondChild.type).toBe("span");

      const firstSlot = $claimTemplateAnchor(first, "slot");
      const secondSlot = $claimTemplateAnchor(second, "slot");
      expect(firstSlot).not.toBe(secondSlot);

      return [first, second] as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<main><span>First</span><!--$v~slot--></main><main><span>First</span><!--$v~slot--></main>',
    );
  });

  it("uses the simple-tag path for empty and void templates", async () => {
    const result = await renderToServer(() => {
      const empty = $staticTemplate("<div></div>")();
      const input = $template("<input>")();

      return [empty, input] as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<div></div><input>");
  });

  it("rejects malformed template markup and unsupported comments", async () => {
    const invalid = [
      "<div><span>Missing closing tags</div>",
      "<div></div></div>",
      "<div><!--unsupported--></div>",
      "<div><!--$vslot</div>",
      "<div></div><span></span>",
      "",
    ];

    for (const markup of invalid) {
      await expect(
        renderToServer(() => {
          const createTemplate = $template(markup);
          return createTemplate() as unknown as JSX.Element;
        }, "string"),
      ).rejects.toThrow();
    }
  });

  it("rejects a missing template anchor and invalid sibling offsets", async () => {
    await expect(
      renderToServer(() => {
        const root = $template("<div><span>Only child</span></div>")();
        $claimTemplateAnchor(root, "missing");
        return root as unknown as JSX.Element;
      }, "string"),
    ).rejects.toThrow("Missing dynamic child anchor");

    await expect(
      renderToServer(() => {
        const root = $template("<div><span>Only child</span></div>")();
        const child = $child(root);
        $sibling(child as unknown as SSR_NODE, -1);
        return root as unknown as JSX.Element;
      }, "string"),
    ).rejects.toThrow(RangeError);
  });

  it("accepts legacy template anchor markers", async () => {
    const result = await renderToServer(() => {
      const root = $template("<div><!--vynn:slot:legacy--><!--vynn:slot:start-label--><!--vynn:slot:label--></div>")();
      const legacy = $claimTemplateAnchor(root, "legacy");
      const start = $claimTemplateAnchor(root, "start-label");
      const end = $claimTemplateAnchor(root, "label");

      expect(legacy).toBe(root.children[0]);
      expect(start).toBe(root.children[1]);
      expect(end).toBe(root.children[2]);

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<div><!--$vlegacy--><!--$vslabel--><!--$vlabel--></div>");
  });

  it("preserves SVG and foreignObject child namespaces in SSR templates", async () => {
    const result = await renderToServer(() => {
      const root = $template(
        '<svg><foreignObject><div>HTML content</div><svg><circle cx="1"></circle></svg></foreignObject></svg>',
      )() as unknown as SSR_ELEMENT;
      const foreignObject = root.children[0] as SSR_ELEMENT;
      const html = foreignObject.children[0] as SSR_ELEMENT;
      const nestedSVG = foreignObject.children[1] as SSR_ELEMENT;

      expect(root.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(foreignObject.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
      expect(nestedSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<svg><foreignObject><div>HTML content</div><svg><circle cx="1"></circle></svg></foreignObject></svg>',
    );
  });


  it("serializes static SVG templates with the correct child namespaces", async () => {
    const result = await renderToServer(() => {
      const createIcon = $staticTemplate(
        '<svg viewBox="0 0 12 12"><foreignObject><div>HTML</div><svg><circle cx="1"></circle></svg></foreignObject></svg>',
      );
      const root = createIcon() as unknown as SSR_ELEMENT;
      const foreignObject = root.children[0] as SSR_ELEMENT;
      const html = foreignObject.children[0] as SSR_ELEMENT;
      const nestedSVG = foreignObject.children[1] as SSR_ELEMENT;

      expect(root.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(foreignObject.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
      expect(nestedSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");

      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe(
      '<svg viewBox="0 0 12 12"><foreignObject><div>HTML</div><svg><circle cx="1"></circle></svg></foreignObject></svg>',
    );
  });

});
