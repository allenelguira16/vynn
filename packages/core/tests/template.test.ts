import { afterEach, describe, expect, it, vi } from "vitest";
import { HTML_NAMESPACE, SVG_NAMESPACE, withDOMNamespace } from "../src/render/namespace";
import { $insert } from "../src/render/insert";
import { $template } from "../src/render/template";
import { SSR_ELEMENT } from "../src/server/nodes";
import { renderNodes } from "../src/server/serialize";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server templates", () => {
  it("parses compiled markup, decodes entities, and preserves dynamic slot anchors", async () => {
    vi.stubEnv("SSR", true);

    const root = $template<HTMLElement>(
      '<main class="shell"><p>Hello &amp; welcome</p><!--$v0--></main>'
    )() as unknown as SSR_ELEMENT;

    expect(root).toBeInstanceOf(SSR_ELEMENT);
    await expect(renderNodes([root])).resolves.toBe(
      '<main class="shell"><p>Hello &amp; welcome</p><!--$v0--></main>'
    );
  });

  it("parses raw-text and RCDATA elements without treating their content as markup", async () => {
    vi.stubEnv("SSR", true);

    const root = $template<HTMLElement>(
      '<main title="1 > 0"><script>if (left < right) value = "&amp;";</script><title>2 &lt; 3</title><textarea>a &amp; b</textarea><p>&#x27; &copy;</p></main>'
    )() as unknown as SSR_ELEMENT;

    await expect(renderNodes([root])).resolves.toBe(
      '<main title="1 &gt; 0"><script>if (left < right) value = "&amp;";</script><title>2 &lt; 3</title><textarea>a &amp; b</textarea><p>&#39; ©</p></main>'
    );
  });

  it("renders dynamic RCDATA slots without leaking marker comments", async () => {
    vi.stubEnv("SSR", true);

    const root = $template<HTMLElement>(
      "<main><title>Page <!--$v0--> end</title><textarea>value: <!--$v1--></textarea></main>"
    )() as unknown as SSR_ELEMENT;
    const title = root.children[0] as SSR_ELEMENT;
    const textarea = root.children[1] as SSR_ELEMENT;

    $insert(title, () => "Home", "0");
    $insert(textarea, () => "sample", "1");

    await expect(renderNodes([root])).resolves.toBe(
      "<main><title>Page Home end</title><textarea>value: sample</textarea></main>"
    );
  });

  it("creates independent trees from the cached blueprint", () => {
    vi.stubEnv("SSR", true);

    const create = $template<HTMLElement>("<main><p>Static</p></main>");
    const first = create() as unknown as SSR_ELEMENT;
    const second = create() as unknown as SSR_ELEMENT;

    first.attributes.class = "first";
    (first.children[0] as SSR_ELEMENT).attributes["data-instance"] = "one";

    expect(second.attributes.class).toBeUndefined();
    expect((second.children[0] as SSR_ELEMENT).attributes["data-instance"]).toBeUndefined();
    expect(first.children[0]).not.toBe(second.children[0]);
  });

  it("keys cached templates by their active namespace", () => {
    vi.stubEnv("SSR", true);

    const create = $template<HTMLElement>("<g><circle /></g>");
    const svgRoot = withDOMNamespace(
      SVG_NAMESPACE,
      () => create() as unknown as SSR_ELEMENT
    );
    const htmlRoot = withDOMNamespace(
      HTML_NAMESPACE,
      () => create() as unknown as SSR_ELEMENT
    );

    expect(svgRoot.namespaceURI).toBe(SVG_NAMESPACE);
    expect((svgRoot.children[0] as SSR_ELEMENT).namespaceURI).toBe(SVG_NAMESPACE);
    expect(htmlRoot.namespaceURI).toBe(HTML_NAMESPACE);
    expect((htmlRoot.children[0] as SSR_ELEMENT).namespaceURI).toBe(HTML_NAMESPACE);
  });

  it("switches descendants back to HTML inside SVG foreignObject", () => {
    vi.stubEnv("SSR", true);

    const root = $template<HTMLElement>(
      "<svg><foreignObject><div>HTML content</div></foreignObject></svg>"
    )() as unknown as SSR_ELEMENT;
    const foreignObject = root.children[0] as SSR_ELEMENT;
    const div = foreignObject.children[0] as SSR_ELEMENT;

    expect(root.namespaceURI).toBe(SVG_NAMESPACE);
    expect(foreignObject.namespaceURI).toBe(SVG_NAMESPACE);
    expect(div.namespaceURI).toBe(HTML_NAMESPACE);
  });
});
