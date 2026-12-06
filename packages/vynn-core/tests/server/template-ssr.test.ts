import { describe, expect, it } from "vitest";

import {
  $child,
  $claimTemplateAnchor,
  $finishTemplate,
  $sibling,
  $template,
} from "../../src/render/$template";
import { $insert } from "../../src/render/$insert";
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
      const createCard = $template(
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

  it("builds template-element children and sibling navigation on the server", async () => {
    const result = await renderToServer(() => {
      const root = $template("<template><span>First</span><b>Second</b></template>")();
      const first = $child(root as unknown as SSR_ELEMENT) as unknown as SSR_ELEMENT;
      const second = $sibling(first as unknown as SSR_NODE) as unknown as SSR_ELEMENT;

      expect(first.type).toBe("span");
      expect(second.type).toBe("b");
      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<template><span>First</span><b>Second</b></template>");
  });

  it("uses the simple-tag path for empty and void templates", async () => {
    const result = await renderToServer(() => {
      const empty = $template("<div></div>")();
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
      const createIcon = $template(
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

  it("navigates detached rootless template siblings during SSR", async () => {
    const result = await renderToServer(() => {
      const roots = $template(
        "<section><span>First</span></section><aside>Second</aside>",
        { fragment: true, dynamic: true },
      )();
      const first = $child(roots) as unknown as SSR_ELEMENT;
      const second = $sibling(first as unknown as SSR_NODE) as unknown as SSR_ELEMENT;

      expect(first.type).toBe("section");
      expect(second.type).toBe("aside");
      return roots as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<section><span>First</span></section><aside>Second</aside>");
  });

  it("creates rootless static fragment templates with text and empty-text roots", async () => {
    const result = await renderToServer(() => {
      const createFragment = $template("Name: <!--$0--> Hi", { fragment: true });
      const nodes = createFragment();

      expect(Array.isArray(nodes)).toBe(true);
      expect(nodes).toHaveLength(3);
      return nodes as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("Name: <!--$0--> Hi");
  });

  it("inserts dynamic root fragment children into the shared template array", async () => {
    const result = await renderToServer(() => {
      const roots = $template("Name: <!--$v0--> Hi", { fragment: true, dynamic: true })();
      $insert(roots, "Allen", "0");
      $finishTemplate(roots);
      return roots as unknown as JSX.Element;
    }, "string");
    expect(result.body).toBe("Name: <!--/-->Allen<!--$v0--> Hi");
  });

  it("creates rootless static fragments with multiple element roots", async () => {
    const result = await renderToServer(() => {
      const createFragment = $template(
        "<dt>Apple</dt><dd>A fruit</dd>",
        { fragment: true },
      );
      return createFragment() as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<dt>Apple</dt><dd>A fruit</dd>");
  });

  it("creates dynamic rootless fragment templates on the server", async () => {
    const result = await renderToServer(() => {
      const createFragment = $template(
        "<dt>Apple</dt><dd><!--$v0--></dd>",
        { fragment: true, dynamic: true },
      );
      return createFragment() as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<dt>Apple</dt><dd><!--$v0--></dd>");
  });

});