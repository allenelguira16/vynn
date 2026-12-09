import { describe, expect, it } from "vitest";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import { createSSRAsync, createSSRComment, createSSRErrorBoundary, createSSRNode, createSSRText } from "../src/server/nodes";
import { renderToServerStream } from "../src/server/render-to-server.stream";
import { $registerHead } from "../src/render/head-runtime";

async function readAll(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let output = "";

  while (true) {
    const result = await reader.read();
    if (result.done) break;
    output += decoder.decode(result.value, { stream: true });
  }

  return output + decoder.decode();
}

describe("server stream serialization edge coverage", () => {
  it("serializes empty and adjacent text, comments, void elements, and raw content", async () => {
    const main = createSSRNode("main");
    main.attributes.title = 'A & "B"';
    main.appendChild(createSSRText(""));
    main.appendChild(createSSRText("one"));
    main.appendChild(createSSRText("two"));
    main.appendChild(createSSRComment("unsafe--tail-"));

    const image = createSSRNode("img");
    image.attributes.alt = "A&B";
    main.appendChild(image);

    const raw = createSSRNode("section");
    raw.innerHTML = "<strong>trusted</strong>";
    main.appendChild(raw);

    const script = createSSRNode("script");
    script.rawTextContent = "if (left < right) {}";
    main.appendChild(script);

    const html = await readAll(renderToServerStream(() => main).body);

    expect(html).toContain('title="A &amp; &quot;B&quot;"');
    expect(html).toContain("<!--$0--><!--/-->one<!--/-->two<!--/-->");
    expect(html).toContain("<!--unsafe- -tail- -->");
    expect(html).toContain('<img alt="A&amp;B">');
    expect(html).toContain('<section data-vynn-raw-html=""><strong>trusted</strong></section>');
    expect(html).toContain("<script>if (left < right) {}</script>");
  });

  it("rejects void elements containing children or raw content", async () => {
    const withChildren = createSSRNode("img");
    withChildren.appendChild(createSSRText("not allowed"));

    const first = renderToServerStream(() => withChildren).body.getReader();
    await expect(first.read()).rejects.toThrow(/void element cannot have children or raw HTML/);

    const withRawHTML = createSSRNode("input");
    withRawHTML.innerHTML = "<b>not allowed</b>";

    const second = renderToServerStream(() => withRawHTML).body.getReader();
    await expect(second.read()).rejects.toThrow(/void element cannot have children or raw HTML/);
  });

  it("retries deferred children that suspend again with a NotReadyError", async () => {
    let finish!: () => void;
    let ready = false;
    const retry = new Promise<void>(resolve => { finish = resolve; });

    const boundary = createSSRAsync(
      () => [createSSRText("waiting")],
      () => {
        if (!ready) throw new NotReadyError(retry);
        return [createSSRText("resolved after retry")];
      },
      [Promise.resolve()]
    );

    const reader = renderToServerStream(() => boundary).body.getReader();
    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("waiting");

    ready = true;
    finish();

    const patch = await reader.read();
    expect(new TextDecoder().decode(patch.value)).toContain("resolved after retry");
    expect((await reader.read()).done).toBe(true);
  });

  it("drains multiple sibling async boundaries before closing", async () => {
    const main = createSSRNode("main");
    main.appendChild(createSSRAsync(
      () => [createSSRText("first loading")],
      () => [createSSRText("first ready")],
      [Promise.resolve()]
    ));
    main.appendChild(createSSRAsync(
      () => [createSSRText("second loading")],
      () => [createSSRText("second ready")],
      [Promise.resolve()]
    ));

    const html = await readAll(renderToServerStream(() => main).body);
    expect(html).toContain("first loading");
    expect(html).toContain("second loading");
    expect(html).toContain("first ready");
    expect(html).toContain("second ready");
  });

  it("emits head patches without a nonce when deferred head entries change", async () => {
    const App = () => {
      $registerHead("title", { children: "Before" });
      return createSSRAsync(
        () => [createSSRText("loading")],
        () => {
          $registerHead("title", { children: "After" });
          return [createSSRText("ready")];
        },
        [Promise.resolve()]
      );
    };

    const reader = renderToServerStream(App).body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("loading");
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready");

    const headPatch = new TextDecoder().decode((await reader.read()).value);
    expect(headPatch).toContain("After");
    expect(headPatch).not.toContain("nonce=");
    expect((await reader.read()).done).toBe(true);
  });

  it("propagates a non-Error failure thrown by a Catch fallback", async () => {
    const App = () => createSSRErrorBoundary(
      () => { throw new Error("child failed"); },
      () => { throw "fallback failed with a non-Error"; }
    );

    const reader = renderToServerStream(App).body.getReader();
    await expect(reader.read()).rejects.toBe("fallback failed with a non-Error");
  });

  it("uses the request signal when no explicit signal is supplied", async () => {
    const controller = new AbortController();
    const request = new Request("https://example.test/abort", { signal: controller.signal });
    const pending = createSSRAsync(
      () => [createSSRText("waiting")],
      () => [createSSRText("never")],
      [new Promise<void>(() => {})]
    );

    const reader = renderToServerStream(() => pending, undefined, { request }).body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("waiting");

    controller.abort();
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
  });
});
