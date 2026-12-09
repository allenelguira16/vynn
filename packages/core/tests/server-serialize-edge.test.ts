import { describe, expect, it } from "vitest";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import {
  createSSRAsync,
  createSSRComment,
  createSSRNode,
  createSSRErrorBoundary,
  createSSRText
} from "../src/server/nodes";
import { escapeHTML, renderNodes } from "../src/server/serialize";

describe("SSR serializer edge cases", () => {
  it("escapes all HTML-sensitive characters and comment delimiters", async () => {
    expect(escapeHTML("&<>\"'")).toBe("&amp;&lt;&gt;&quot;&#39;");
    const output = await renderNodes([
      createSSRText("&"),
      createSSRText("<"),
      createSSRComment("first--second-")
    ]);

    expect(output).toBe("&amp;<!--/-->&lt;<!--first- -second- -->");
  });

  it("serializes raw HTML and raw text with escaped attributes", async () => {
    const rawHTML = createSSRNode("div");
    rawHTML.attributes.title = "A & B";
    rawHTML.innerHTML = "<strong>trusted</strong>";

    const rawText = createSSRNode("script");
    rawText.attributes.nonce = "a\"b";
    rawText.rawTextContent = "if (a < b) value = '&';";

    await expect(renderNodes([rawHTML, rawText])).resolves.toBe(
      '<div title="A &amp; B" data-vynn-raw-html=""><strong>trusted</strong></div>' +
      '<script nonce="a&quot;b">if (a < b) value = \'&\';</script>'
    );
  });

  it("serializes void elements and rejects all forms of void content", async () => {
    await expect(renderNodes([createSSRNode("br")])).resolves.toBe("<br>");

    const withChildren = createSSRNode("img");
    withChildren.appendChild(createSSRText("not allowed"));
    await expect(renderNodes([withChildren])).rejects.toThrow(/void element/);

    const withHTML = createSSRNode("input");
    withHTML.innerHTML = "raw";
    await expect(renderNodes([withHTML])).rejects.toThrow(/void element/);

    const withRawText = createSSRNode("hr");
    withRawText.rawTextContent = "raw";
    await expect(renderNodes([withRawText])).rejects.toThrow(/void element/);
  });

  it("rejects unsafe serialized attribute names", async () => {
    const element = createSSRNode("div");
    element.attributes["bad name"] = "value";
    await expect(renderNodes([element])).rejects.toThrow(/Invalid SSR attribute name/);
  });

  it("escapes text and discards comments while rendering RCDATA", async () => {
    await expect(renderNodes([
      createSSRText("A < B & C"),
      createSSRComment("not a DOM comment"),
      createSSRText("D")
    ], undefined, true)).resolves.toBe("A &lt; B &amp; CD");

    const title = createSSRNode("title");
    title.appendChild(createSSRText("A < B"));
    title.appendChild(createSSRComment("ignored"));
    await expect(renderNodes([title])).resolves.toBe("<title>A &lt; B</title>");
  });

  it("retries async children when another resource suspends during resolution", async () => {
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const first = new Promise<void>(resolvePromise => { finishFirst = resolvePromise; });
    const second = new Promise<void>(resolvePromise => { finishSecond = resolvePromise; });
    let signalSecond!: () => void;
    const secondRequested = new Promise<void>(resolvePromise => { signalSecond = resolvePromise; });
    let attempts = 0;

    const asyncNode = createSSRAsync(
      () => [createSSRText("loading")],
      () => {
        attempts++;
        if (attempts === 1) {
          signalSecond();
          throw new NotReadyError(second);
        }
        return [createSSRText("settled")];
      },
      [first]
    );

    const rendered = renderNodes([asyncNode]);
    finishFirst();
    await secondRequested;
    finishSecond();

    await expect(rendered).resolves.toBe("settled");
    expect(attempts).toBe(2);
  });

  it("catches Error instances at boundaries but rethrows non-Error values", async () => {
    const boundary = createSSRErrorBoundary(
      () => { throw new Error("child error"); },
      error => [createSSRText("fallback:" + error.message)]
    );
    await expect(renderNodes([boundary])).resolves.toBe("fallback:child error");

    const invalidBoundary = createSSRErrorBoundary(
      () => { throw "not an Error"; },
      () => [createSSRText("unreachable")]
    );
    await expect(renderNodes([invalidBoundary])).rejects.toBe("not an Error");
  });

  it("rejects aborted work and unknown SSR node values", async () => {
    const controller = new AbortController();
    const reason = new Error("render aborted");
    controller.abort(reason);

    await expect(renderNodes([createSSRText("ignored")], controller.signal))
      .rejects.toBe(reason);
    await expect(renderNodes([{} as never])).rejects.toThrow(/Unknown SSR node/);
  });

  it("aborts a pending async wait when the signal is cancelled", async () => {
    const controller = new AbortController();
    const pending = new Promise<void>(() => {});
    const asyncNode = createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [pending]
    );

    const rendered = renderNodes([asyncNode], controller.signal);
    controller.abort(new Error("cancelled pending render"));
    await expect(rendered).rejects.toThrow("cancelled pending render");
  });
  it("escapes raw HTML and raw-text descendants while rendering RCDATA", async () => {
    const title = createSSRNode("title");
    const rawHTML = createSSRNode("div");
    rawHTML.innerHTML = "<strong>raw</strong>";
    const rawText = createSSRNode("script");
    rawText.rawTextContent = "if (left < right) value = '&';";
    title.appendChild(rawHTML);
    title.appendChild(rawText);

    await expect(renderNodes([title])).resolves.toBe(
      "<title>&lt;strong&gt;raw&lt;/strong&gt;if (left &lt; right) value = &#39;&amp;&#39;;</title>"
    );
  });

  it("honors cancellation when a settled async wait races the abort event", async () => {
    const controller = new AbortController();
    const reason = new Error("abort raced settled promises");
    const pending = createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [Promise.resolve()]
    );

    const rendered = renderNodes([pending], controller.signal);
    controller.abort(reason);

    await expect(rendered).rejects.toBe(reason);
  });

});
