import { describe, expect, it } from "vitest";
import { onDestroy } from "../src/life-cycle/on-destroy";
import {
  createSSRAsync,
  createSSRErrorBoundary,
  createSSRNode,
  createSSRText
} from "../src/server/nodes";
import { renderToServerStream } from "../src/server/render-to-server.stream";
import { $registerHead } from "../src/render/head-runtime";
import {
  getSSRRequestContext,
  setSSRResponseStatus
} from "../src/context/ssr-request-context";

describe("renderToServerStream", () => {
  it("rejects invalid components and pre-aborted requests before creating a stream", () => {
    expect(() => renderToServerStream(null as never))
      .toThrow(/requires a component function/);

    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);

    let evaluated = false;
    expect(() => renderToServerStream(() => {
      evaluated = true;
      return createSSRText("never");
    }, undefined, { signal: controller.signal })).toThrow(reason);
    expect(evaluated).toBe(false);
  });

  it("disposes the request owner when synchronous component evaluation throws", () => {
    let destroyed = false;

    expect(() => renderToServerStream(() => {
      onDestroy(() => { destroyed = true; });
      throw new Error("component failed before stream creation");
    })).toThrow("component failed before stream creation");

    expect(destroyed).toBe(true);
  });

  it("errors the stream when initial serialization fails", async () => {
    let destroyed = false;
    const invalid = createSSRNode("div");
    invalid.attributes["bad name"] = "invalid";

    const result = renderToServerStream(() => {
      onDestroy(() => { destroyed = true; });
      return invalid;
    });
    const reader = result.body.getReader();

    await expect(reader.read()).rejects.toThrow(/Invalid SSR attribute name/);
    expect(destroyed).toBe(true);
  });

  it("does not render a user Catch fallback for non-Error values in a deferred boundary", async () => {
    const App = () => createSSRErrorBoundary(
      () => [createSSRAsync(
        () => [createSSRText("waiting")],
        () => { throw "string rejection"; },
        [Promise.resolve()]
      )],
      () => [createSSRText("must not render")]
    );

    const { body } = renderToServerStream(App);
    const reader = body.getReader();
    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("waiting");

    await expect(reader.read()).rejects.toBe("string rejection");
  });

  it("keeps the head patch stream silent when an async child adds no head changes", async () => {
    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [Promise.resolve()]
    );

    const { body } = renderToServerStream(App);
    const reader = body.getReader();

    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("loading");

    const patch = await reader.read();
    expect(new TextDecoder().decode(patch.value)).toContain("ready");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("emits fallback HTML first, then a resolved boundary patch", async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });

    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [pending]
    );

    const { body } = renderToServerStream(App);
    const reader = body.getReader();

    const initial = await reader.read();
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("loading");
    expect(initialHTML).toContain("vynn:async:start:0");
    expect(initialHTML).toContain("vynn:async:end:0");

    finish("settled");

    const patch = await reader.read();
    const patchHTML = new TextDecoder().decode(patch.value);
    expect(patchHTML).toContain('data-vynn-stream-patch="0"');
    expect(patchHTML).toContain("ready");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("streams async content inside a title using a hidden text marker", async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const main = createSSRNode("main");
    const title = createSSRNode("title");

    title.appendChild(createSSRText("Page "));
    title.appendChild(createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [pending]
    ));
    main.appendChild(title);

    const { body } = renderToServerStream(() => main);
    const reader = body.getReader();

    const initial = await reader.read();
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("<title>");
    expect(initialHTML).toContain("loading");
    expect(initialHTML).not.toContain("vynn:async:start");
    expect(initialHTML).not.toContain("<!--vynn:async");

    finish("settled");

    const patch = await reader.read();
    const patchHTML = new TextDecoder().decode(patch.value);
    expect(patchHTML).toContain('data-vynn-stream-patch="0"');
    expect(patchHTML).toContain("ready");
    expect(patchHTML).toContain("createTreeWalker(document,4)");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("routes deferred Catch fallback failures to the enclosing boundary", async () => {
    const App = () => createSSRErrorBoundary(
      () => [
        createSSRErrorBoundary(
          () => [
            createSSRAsync(
              () => [createSSRText("inner loading")],
              () => { throw new Error("inner child failed"); },
              [Promise.resolve()]
            )
          ],
          () => { throw new Error("inner fallback failed"); }
        )
      ],
      error => [createSSRText("outer:" + error.message)]
    );

    const { body } = renderToServerStream(App);
    const reader = body.getReader();

    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("inner loading");

    const patch = await reader.read();
    expect(new TextDecoder().decode(patch.value)).toContain("outer:inner fallback failed");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("propagates request context into deferred stream callbacks", async () => {
    const request = new Request("https://example.test/stream");

    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => {
        const context = getSSRRequestContext();
        expect(context.request).toBe(request);
        context.response.headers.set("x-streamed", "yes");
        setSSRResponseStatus(203);
        return [createSSRText("streamed")];
      },
      [Promise.resolve()]
    );

    const result = renderToServerStream(App, undefined, { request });
    expect(result.response.status).toBe(200);

    const reader = result.body.getReader();
    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("loading");

    const patch = await reader.read();
    expect(new TextDecoder().decode(patch.value)).toContain("streamed");

    expect(result.response.status).toBe(203);
    expect(result.response.headers.get("x-streamed")).toBe("yes");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("emits head patches when an async boundary registers new head entries", async () => {
    const App = () => {
      $registerHead("title", { children: "Initial title" });

      return createSSRAsync(
        () => [createSSRText("loading")],
        () => {
          $registerHead("title", { children: "Loaded title" });
          $registerHead("meta", {
            name: "description",
            content: "Resolved async content"
          });
          return [createSSRText("ready")];
        },
        [Promise.resolve()]
      );
    };

    const result = renderToServerStream(App, undefined, { nonce: "test-nonce" });
    expect(result.head.render()).toContain('data-vynn-head-key="title"');
    expect(result.head.render()).toContain("Initial title");

    const reader = result.body.getReader();
    const initial = await reader.read();
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("loading");

    const bodyPatch = await reader.read();
    const bodyPatchHTML = new TextDecoder().decode(bodyPatch.value);
    expect(bodyPatchHTML).toContain("ready");

    const headPatch = await reader.read();
    const headPatchHTML = new TextDecoder().decode(headPatch.value);
    // The patch transports the snapshot as an escaped JavaScript string.
    expect(headPatchHTML).toContain("Loaded title");
    expect(headPatchHTML).toContain("data-vynn-head-key");
    expect(headPatchHTML).toContain("Resolved async content");
    expect(headPatchHTML).toContain('nonce="test-nonce"');
    expect(headPatchHTML).toContain("data-vynn-head-key");

    expect(result.head.render()).toContain("Loaded title");
    expect(result.head.render()).toContain("Resolved async content");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("streams the nearest Catch fallback when deferred child rendering fails", async () => {
    const App = () => createSSRErrorBoundary(
      () => {
        const main = createSSRNode("main");
        main.appendChild(createSSRAsync(
          () => [createSSRText("loading")],
          () => { throw new Error("deferred child failed"); },
          [Promise.resolve()]
        ));
        return [main];
      },
      error => [createSSRText("caught:" + error.message)]
    );

    const { body } = renderToServerStream(App);
    const reader = body.getReader();

    const initial = await reader.read();
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("loading");

    const patch = await reader.read();
    const patchHTML = new TextDecoder().decode(patch.value);
    expect(patchHTML).toContain("caught:deferred child failed");

    const complete = await reader.read();
    expect(complete.done).toBe(true);
  });

  it("disposes the request owner when the stream is cancelled", async () => {
    let destroyed = false;
    const App = () => {
      onDestroy(() => { destroyed = true; });
      return createSSRAsync(
        () => [createSSRText("waiting")],
        () => [createSSRText("done")],
        [new Promise<void>(() => {})]
      );
    };

    const { body } = renderToServerStream(App);
    const reader = body.getReader();
    await reader.read();
    await reader.cancel();

    expect(destroyed).toBe(true);
  });

  it("errors a pending stream when its request AbortSignal is aborted", async () => {
    const controller = new AbortController();
    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [new Promise<void>(() => {})]
    );

    const { body } = renderToServerStream(App, undefined, { signal: controller.signal });
    const reader = body.getReader();
    await reader.read();

    controller.abort(new Error("stream aborted"));

    await expect(reader.read()).rejects.toThrow("stream aborted");
  });
  it("serializes raw HTML and raw text under an RCDATA parent as text", async () => {
    const title = createSSRNode("title");
    const rawHTML = createSSRNode("div");
    rawHTML.innerHTML = "<strong>raw</strong>";
    const rawText = createSSRNode("script");
    rawText.rawTextContent = "left < right";
    title.appendChild(rawHTML);
    title.appendChild(rawText);

    const { body } = renderToServerStream(() => title);
    const reader = body.getReader();
    const initial = await reader.read();

    expect(new TextDecoder().decode(initial.value)).toBe(
      "<title>&lt;strong&gt;raw&lt;/strong&gt;left &lt; right</title>"
    );
    expect((await reader.read()).done).toBe(true);
  });

  it("errors the stream for an unknown nested SSR node", async () => {
    const parent = createSSRNode("main");
    parent.children.push({} as never);

    const { body } = renderToServerStream(() => parent);
    const reader = body.getReader();

    await expect(reader.read()).rejects.toThrow(/Unknown SSR node in stream/);
  });

  it("honors cancellation when the initial async promise settles with the abort event", async () => {
    const controller = new AbortController();
    const reason = new Error("stream abort raced settled promises");
    const App = () => createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [Promise.resolve()]
    );

    const { body } = renderToServerStream(App, undefined, { signal: controller.signal });
    const reader = body.getReader();
    const initialRead = reader.read();

    controller.abort(reason);

    expect(new TextDecoder().decode((await initialRead).value)).toContain("loading");
    await expect(reader.read()).rejects.toBe(reason);
  });

});
