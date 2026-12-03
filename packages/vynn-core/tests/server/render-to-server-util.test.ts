import { describe, expect, it, vi } from "vitest";

import {
  flattenSSRNodes,
  hasNoHTMLTags,
  joinHTMLElements,
  renderComment,
  renderElement,
  renderErrorBoundaryAsync,
  renderErrorBoundaryRange,
  renderErrorBoundarySync,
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

  it("renders a successful sync error boundary and a stored fallback", () => {
    const success = createSSRErrorBoundary(
      1,
      () => [createSSRText("fallback")],
      () => [createSSRText("child")],
    );
    const alreadyFailed = createSSRErrorBoundary(
      2,
      () => [createSSRText("stored fallback")],
      () => [createSSRText("must not render")],
      new Error("earlier failure"),
    );
    const resolve = (nodes: SSR_NODE[]) => renderNodes(nodes);

    expect(renderErrorBoundarySync(success, resolve)).toContain("child");
    expect(renderErrorBoundarySync(alreadyFailed, resolve)).toContain("stored fallback");
  });

  it("uses a fallback only when the current sync boundary claims the error", () => {
    const failure = new Error("child failed");
    const boundary: ReturnType<typeof createSSRErrorBoundary> = createSSRErrorBoundary(
      3,
      () => [createSSRText("recovered")],
      () => {
        throw failure;
      },
      undefined,
      () => boundary,
    );

    expect(renderErrorBoundarySync(boundary, renderNodes)).toContain("recovered");

    const unhandled = createSSRErrorBoundary(
      4,
      () => [createSSRText("wrong fallback")],
      () => {
        throw failure;
      },
      undefined,
      () => undefined,
    );
    expect(() => renderErrorBoundarySync(unhandled, renderNodes)).toThrow(failure);

    const nonError = createSSRErrorBoundary(
      5,
      () => [createSSRText("wrong fallback")],
      () => {
        throw "not an Error";
      },
      undefined,
      () => nonError,
    );
    expect(() => renderErrorBoundarySync(nonError, renderNodes)).toThrow("not an Error");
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
