/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { withHydration } from "../src/client/hydration-runtime";
import { HTML_NAMESPACE, SVG_NAMESPACE, withDOMNamespace } from "../src/render/namespace";
import {
  $child,
  $claimTemplateAnchor,
  $finishTemplate,
  $sibling,
  $template,
  setStaticTemplateHydrator
} from "../src/render/template";
import { SSR_COMMENT, SSR_ELEMENT } from "../src/server/nodes";
import { renderNodes } from "../src/server/serialize";

afterEach(() => vi.unstubAllEnvs());

describe("template parser and helpers edge cases", () => {
  it("decodes valid and invalid numeric entities without losing unknown names", async () => {
    vi.stubEnv("SSR", true);
    const root = $template<HTMLElement>(
      "<main>&#65; &#x42; &#0; &#xD800; &#x110000; &unknown; &apos; &copy;</main>"
    )() as unknown as SSR_ELEMENT;

    await expect(renderNodes([root])).resolves.toBe(
      "<main>A B � � � &amp;unknown; &#39; ©</main>"
    );
  });

  it("parses quoted and unquoted attributes containing greater-than characters", async () => {
    vi.stubEnv("SSR", true);
    const root = $template<HTMLElement>(
      "<main title=\"left > right\" data-note='one > two' data-id=unquoted disabled></main>"
    )() as unknown as SSR_ELEMENT;

    await expect(renderNodes([root])).resolves.toBe(
      '<main title="left &gt; right" data-note="one &gt; two" data-id="unquoted" disabled=""></main>'
    );
  });

  it("treats ordinary comments inside RCDATA as text and preserves Vynn markers", async () => {
    vi.stubEnv("SSR", true);
    const root = $template<HTMLElement>(
      "<main><title>a<!-- ordinary -->b<!--$0--><!--$v2-->c</title></main>"
    )() as unknown as SSR_ELEMENT;

    await expect(renderNodes([root])).resolves.toBe(
      "<main><title>a&lt;!-- ordinary --&gt;bc</title></main>"
    );
  });

  it("recognizes all supported raw-text elements and ignores closing-tag prefixes", async () => {
    vi.stubEnv("SSR", true);
    const root = $template<HTMLElement>(
      '<main><script>const x = "</scripture>";</script><style>.x { content: "<tag>"; }</style><xmp><b>x</b></xmp><iframe>raw</iframe><noembed>fallback</noembed><noframes>frames</noframes></main>'
    )() as unknown as SSR_ELEMENT;

    await expect(renderNodes([root])).resolves.toBe(
      '<main><script>const x = "</scripture>";</script><style>.x { content: "<tag>"; }</style><xmp><b>x</b></xmp><iframe>raw</iframe><noembed>fallback</noembed><noframes>frames</noframes></main>'
    );
  });

  it("rejects unterminated comments, tags, raw text, and invalid tag structure", () => {
    vi.stubEnv("SSR", true);

    expect(() => $template<HTMLElement>("<main><!-- unterminated")())
      .toThrow(/Unterminated comment/);
    expect(() => $template<HTMLElement>("<main")())
      .toThrow(/Unterminated tag/);
    expect(() => $template<HTMLElement>("<main><script>missing close</main>")())
      .toThrow(/Missing closing tag for <script>/);
    expect(() => $template<HTMLElement>("< >")())
      .toThrow(/Invalid tag/);
    expect(() => $template<HTMLElement>("</main>")())
      .toThrow(/Unexpected closing tag/);
    expect(() => $template<HTMLElement>("<main></section>")())
      .toThrow(/Mismatched closing tag/);
    expect(() => $template<HTMLElement>("<main>")())
      .toThrow(/not closed/);
  });

  it("requires exactly one element root and rejects non-element roots", () => {
    vi.stubEnv("SSR", true);

    expect(() => $template<HTMLElement>("")()).toThrow(/exactly one root element/);
    expect(() => $template<HTMLElement>("<main></main><aside></aside>")())
      .toThrow(/exactly one root element/);
    expect(() => $template<HTMLElement>("<main></main>trailing text")())
      .toThrow(/exactly one root element/);
  });

  it("resolves SSR children, siblings, and named template anchors", () => {
    vi.stubEnv("SSR", true);
    const root = $template<HTMLElement>(
      "<main><span>first</span><!--$vs3--><!--$v~slot--><!--$v0--><b>second</b></main>"
    )() as unknown as SSR_ELEMENT;
    const first = root.children[0] as SSR_ELEMENT;
    const second = root.children[4] as SSR_ELEMENT;

    expect($child(root, 0)).toBe(first);
    expect($child(root, 4)).toBe(second);
    expect($sibling(first)).toBe(root.children[1]);
    expect($sibling(first, 0)).toBe(first);
    expect($claimTemplateAnchor(root, "start-3")).toBeInstanceOf(SSR_COMMENT);
    expect(($claimTemplateAnchor(root, "slot") as SSR_COMMENT).value).toBe("$v~slot");
    expect(($claimTemplateAnchor(root, "0") as SSR_COMMENT).value).toBe("$v0");
    expect(() => $child(root, 10)).toThrow(/child index/);
    expect(() => $sibling(second)).toThrow(/sibling was not found/);
    expect(() => $claimTemplateAnchor(root, "missing")).toThrow(/anchor was not found/);

    $finishTemplate(root);
  });

  it("uses the DOM child, sibling, and anchor helpers on the client", () => {
    vi.stubEnv("SSR", false);
    const parent = document.createElement("main");
    const first = document.createElement("span");
    const comment = document.createComment("vynn:slot-1");
    const second = document.createElement("b");
    parent.append(first, comment, second);

    expect($child(parent, 0)).toBe(first);
    expect($child(parent, 1)).toBe(comment);
    expect($sibling(first)).toBe(comment);
    expect($sibling(first, 2)).toBe(second);
    expect($claimTemplateAnchor(parent, "slot-1")).toBe(comment);
    expect(() => $child(parent, 9)).toThrow(/child index/);
    expect(() => $sibling(second)).toThrow(/sibling was not found/);
    expect(() => $claimTemplateAnchor(parent, "missing")).toThrow(/anchor was not found/);
  });

  it("clones cached client templates and invokes the static hydrator only while hydrating", () => {
    vi.stubEnv("SSR", false);
    const create = $template<HTMLElement>("<section data-template='cached'><span>text</span></section>");
    const first = create();
    const second = create();

    expect(first).not.toBe(second);
    expect(first.querySelector("span")).not.toBe(second.querySelector("span"));

    const host = document.createElement("main");
    const claimed = document.createElement("section");
    host.appendChild(claimed);
    let hydrations = 0;
    setStaticTemplateHydrator(root => {
      hydrations++;
      expect(root.localName).toBe("section");
      return claimed;
    });

    withHydration(host, () => {
      expect(create()).toBe(claimed);
    });

    expect(hydrations).toBe(1);
    setStaticTemplateHydrator(root => root);
  });

  it("keys server template blueprints by the active namespace", async () => {
    vi.stubEnv("SSR", true);
    const create = $template<HTMLElement>("<g><circle /></g>");
    const svg = withDOMNamespace(SVG_NAMESPACE, () => create() as unknown as SSR_ELEMENT);
    const html = withDOMNamespace(HTML_NAMESPACE, () => create() as unknown as SSR_ELEMENT);

    expect(svg.namespaceURI).toBe(SVG_NAMESPACE);
    expect((svg.children[0] as SSR_ELEMENT).namespaceURI).toBe(SVG_NAMESPACE);
    expect(html.namespaceURI).toBe(HTML_NAMESPACE);
    expect((html.children[0] as SSR_ELEMENT).namespaceURI).toBe(HTML_NAMESPACE);
    await expect(renderNodes([svg, html])).resolves.toContain("<g><circle></circle></g>");
  });
});
