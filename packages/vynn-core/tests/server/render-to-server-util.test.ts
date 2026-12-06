import { describe, expect, it, vi } from "vitest";

import {
  flattenSSRNodes,
  hasNoHTMLTags,
  joinHTMLElements,
  renderComment,
  renderElement,
  renderErrorBoundaryAsync,
  renderErrorBoundaryRange,
  renderNode,
  renderText,
} from "../../src/server/render-to-server.util";
import {
  createSSRErrorBoundary,
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_COMMENT as ReturnTypeComment,
  SSR_TEXT as ReturnTypeText,
  type SSR_NODE,
} from "../../src/render/resolve-node";
import { renderNonceAttribute } from "../../src/server/render-script";

function renderNodes(nodes: SSR_NODE[]): string {
  return nodes.map(node => {
    if (node instanceof ReturnTypeText) return renderText(node);
    if (node instanceof ReturnTypeComment) return renderComment(node);
    return "";
  }).join("");
}

describe("server/render-to-server.util.ts", () => {
  it("escapes optional CSP nonce attributes", () => {
    expect(renderNonceAttribute()).toBe("");
    expect(renderNonceAttribute("per-request-nonce")).toBe(' nonce="per-request-nonce"');
    expect(renderNonceAttribute('nonce"<value')).toBe(' nonce="nonce&quot;&lt;value"');
  });

  it("renders escaped and empty text and comment nodes", () => {
    expect(renderText(createSSRText("Hello & <Vynn>"))).toBe("Hello &amp; &lt;Vynn&gt;");
    expect(renderText(createSSRText(""))).toBe("<!--$0-->");
    expect(renderComment(createSSRComment("marker"))).toBe("<!--marker-->");
    expect(renderErrorBoundaryRange(3, "content")).toContain("content");
  });

  it("preserves raw-text contents without entity escaping", () => {
    for (const tag of ["script", "style", "xmp", "iframe", "noembed", "noframes", "noscript"]) {
      const element = createSSRNode(tag);
      const text = createSSRText('const marker = "<tag>&";');
      element.appendChild(text);

      expect(renderText(text)).toBe(text.value);
      expect(renderElement(element, renderText(text))).toBe(
        `<${tag}>const marker = "<tag>&";</${tag}>`,
      );
    }
  });

  it("compensates for the initial newline dropped from pre and listing contents", () => {
    const lf = String.fromCharCode(10);
    const cr = String.fromCharCode(13);

    for (const [tag, content] of [
      ["pre", lf + "first line"],
      ["pre", cr + lf + "first line"],
      ["listing", cr + "first line"],
    ] as const) {
      expect(renderNode({ type: tag, attributes: {}, children: content })).toBe(
        "<" + tag + ">" + lf + content + "</" + tag + ">",
      );
    }

    expect(renderNode({ type: "pre", attributes: {}, children: "first line" }))
      .toBe("<pre>first line</pre>");
    expect(renderNode({ type: "pre", attributes: {}, children: "<!--marker-->" + lf + "next" }))
      .toBe("<pre><!--marker-->" + lf + "next</pre>");
  });

  it("does not emit empty-text hydration comments inside raw-text elements", () => {
    const script = createSSRNode("script");
    const text = createSSRText("");
    script.appendChild(text);

    expect(renderText(text)).toBe("");
  });

  it("rejects raw-text content that could terminate its parent element", () => {
    for (const [tag, value] of [
      ["script", 'const value = "</ScRiPt><main>unsafe</main>";'],
      ["style", 'body::after { content: "</style>"; }'],
      ["xmp", "text </xmp> after"],
      ["iframe", "fallback </iframe> text"],
    ] as const) {
      const element = createSSRNode(tag);
      const text = createSSRText(value);
      element.appendChild(text);

      expect(() => renderText(text)).toThrow(
        `Raw-text content cannot contain its closing </${tag}> tag.`,
      );
    }
  });

  it("flattens nested SSR children and ignores empty entries", () => {
    const first = createSSRText("first");
    const second = createSSRComment("middle");
    const third = createSSRText("last");

    expect(flattenSSRNodes([first, null, [second, [false, third]]] as never))
      .toEqual([first, second, third]);
    expect(renderNodes([first, second, third])).toBe("first<!--middle-->last");
  });

  it("serializes element attributes and raw HTML", () => {
    const element = createSSRNode("main");
    element.attributes.title = 'Vynn & "friends"';
    element.attributes["data-state"] = "ready";
    element.innerHTML = "<strong>raw</strong>";

    expect(renderElement(element, "ignored children")).toBe(
      '<main title="Vynn &amp; &quot;friends&quot;" data-state="ready" data-vynn-raw-html=""><strong>raw</strong></main>',
    );
    expect(renderNode({
      type: "section",
      attributes: {},
      children: "plain child",
    })).toBe("<section>plain child</section>");
    expect(renderNode({
      type: "section",
      attributes: {},
      innerHTML: "",
      children: "ignored child",
    })).toBe('<section data-vynn-raw-html=""></section>');
  });


  it("rejects executable URL schemes at the final SSR serialization boundary", () => {
    expect(() => renderNode({
      type: "a",
      attributes: { href: "javascript:alert(1)" },
      children: "unsafe",
    })).toThrow("[Vynn] Unsafe URL scheme");

    expect(() => renderNode({
      type: "iframe",
      attributes: { src: "data:text/html,unsafe" },
      children: "",
    })).toThrow("[Vynn] Unsafe URL scheme");

    expect(renderNode({
      type: "a",
      attributes: { href: "https://example.com/" },
      children: "safe",
    })).toBe('<a href="https://example.com/">safe</a>');
  });

  it("warns and ignores content for void elements", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(renderNode({
      type: "img",
      attributes: { alt: "Vynn" },
      children: "",
    })).toBe('<img alt="Vynn">');
    expect(warn).not.toHaveBeenCalled();

    expect(renderNode({
      type: "img",
      attributes: {},
      children: "ignored",
    })).toBe("<img>");
    expect(renderNode({
      type: "input",
      attributes: {},
      innerHTML: "<span>ignored</span>",
      children: "",
    })).toBe("<input>");
    expect(warn).toHaveBeenCalledTimes(2);

    warn.mockRestore();
  });

  it("rejects unsafe attribute names during serialization", () => {
    expect(() => renderNode({
      type: "div",
      attributes: { "bad name": "value" },
      children: "",
    })).toThrow();
  });

  it("separates adjacent plain text but leaves markup boundaries alone", () => {
    expect(joinHTMLElements(["first", "second", "<b>bold</b>", "after", "", "tail"]))
      .toBe("first<!--/-->second<b>bold</b>aftertail");
    expect(hasNoHTMLTags("ordinary text & symbols")).toBe(true);
    expect(hasNoHTMLTags("<span>markup</span>")).toBe(false);
    expect(hasNoHTMLTags("less than < value")).toBe(true);
  });

  it("uses the same fallback rules for asynchronous error boundaries", async () => {
    const failure = new Error("async child failed");
    const boundary: ReturnType<typeof createSSRErrorBoundary> = createSSRErrorBoundary(
      6,
      () => [createSSRText("async recovered")],
      () => {
        throw failure;
      },
      undefined,
      () => boundary,
    );

    const resolve = async (nodes: SSR_NODE[]) => renderNodes(nodes);

    const successful = createSSRErrorBoundary(
      9,
      () => [createSSRText("unused fallback")],
      () => [createSSRText("successful child")],
    );
    await expect(renderErrorBoundaryAsync(successful, resolve)).resolves.toContain("successful child");

    const alreadyFailed = createSSRErrorBoundary(
      10,
      () => [createSSRText("stored async fallback")],
      () => [createSSRText("must not render")],
      new Error("earlier failure"),
    );
    await expect(renderErrorBoundaryAsync(alreadyFailed, resolve)).resolves.toContain("stored async fallback");
    await expect(renderErrorBoundaryAsync(boundary, resolve)).resolves.toContain("async recovered");

    const unhandled = createSSRErrorBoundary(
      7,
      () => [createSSRText("wrong fallback")],
      () => {
        throw failure;
      },
      undefined,
      () => undefined,
    );
    await expect(renderErrorBoundaryAsync(unhandled, resolve)).rejects.toBe(failure);

    const nonError = createSSRErrorBoundary(
      8,
      () => [createSSRText("wrong fallback")],
      () => {
        throw "not an Error";
      },
      undefined,
      () => nonError,
    );
    await expect(renderErrorBoundaryAsync(nonError, resolve)).rejects.toBe("not an Error");
  });
});
