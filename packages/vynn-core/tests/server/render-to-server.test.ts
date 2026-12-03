import { describe, expect, it } from "vitest";

import { renderToServer } from "../../src/server/render-to-server";
import {
  createServerFunctionContext,
  getRequestContext,
  runWithServerFunctionContext,
} from "../../src/runtime/server/function-context";
import {
  allocateAsyncResourceID,
  writeAsyncResourceValue,
} from "../../src/runtime/async/runtime";
import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import {
  createSSRAsync,
  createSSRDeferred,
  createSSRNode,
  createSSRText,
  resolveSSRChild,
} from "../../src/render/resolve-node";
import type { JSX } from "../../src/types/jsx";

describe("server/render-to-server.ts", () => {
  it("renders elements and escapes text and attribute values in sync mode", () => {
    const result = renderToServer(() => {
      const element = createSSRNode("div");
      element.attributes.title = 'Vynn & "friends"';
      element.appendChild(createSSRText("Hello & <Vynn>"));
      return element as unknown as JSX.Element;
    }, "sync");

    expect(result.body).toBe(
      '<div title="Vynn &amp; &quot;friends&quot;">Hello &amp; &lt;Vynn&gt;</div>',
    );
  });

  it("inherits an active request context when no Request argument is supplied", () => {
    const request = new Request("https://app.test/");
    const context = createServerFunctionContext({
      request,
      response: { nonce: "inherited-nonce" },
    });

    const result = runWithServerFunctionContext(context, () =>
      renderToServer(
        () => {
          const id = allocateAsyncResourceID();
          writeAsyncResourceValue(id, "inherited hydration value");
          return createSSRText("inherited content") as unknown as JSX.Element;
        },
        "sync",
      ),
    );

    expect(result.response).toBe(context.response);
    expect(result.body).toContain("inherited hydration value");
    expect(result.body).toContain('<script nonce="inherited-nonce">');
  });

  it("isolates overlapping SSR request context and response nonces", async () => {
    const render = (value: string) =>
      renderToServer(
        () => {
          const context = getRequestContext();
          context.locals.set("render-value", value);
          context.response.nonce = value + "-nonce";
          const hydrationId = allocateAsyncResourceID();
          writeAsyncResourceValue(hydrationId, value + " hydration value");

          return createSSRAsync(
            () => [createSSRText("Loading " + value)],
            () => [
              createSSRText(
                getRequestContext().locals.get<string>("render-value") ?? "missing",
              ),
            ],
            [Promise.resolve()],
          ) as unknown as JSX.Element;
        },
        "async",
        new Request("https://app.test/" + value),
      );

    const [first, second] = await Promise.all([render("first"), render("second")]);

    expect(first.body).toContain("first");
    expect(first.body).not.toContain("second");
    expect(first.body).toContain('<script nonce="first-nonce">');
    expect(first.response?.nonce).toBe("first-nonce");

    expect(second.body).toContain("second");
    expect(second.body).not.toContain("first");
    expect(second.body).toContain('<script nonce="second-nonce">');
    expect(second.response?.nonce).toBe("second-nonce");
  });

  it("applies a request CSP nonce to synchronous async-hydration data", () => {
    const result = renderToServer(
      () => {
        getRequestContext().response.nonce = "sync-nonce";
        const id = allocateAsyncResourceID();
        writeAsyncResourceValue(id, "sync hydration value");
        return createSSRText("sync content") as unknown as JSX.Element;
      },
      "sync",
      new Request("https://app.test/"),
    );

    expect(result.body).toContain("sync hydration value");
    expect(result.body).toContain('<script nonce="sync-nonce">');
  });

  it("applies a request CSP nonce to async-rendered hydration data", async () => {
    const result = await renderToServer(
      () => {
        getRequestContext().response.nonce = "async-nonce";
        const id = allocateAsyncResourceID();
        writeAsyncResourceValue(id, "async hydration value");
        return createSSRText("async content") as unknown as JSX.Element;
      },
      "async",
      new Request("https://app.test/"),
    );

    expect(result.body).toContain("async hydration value");
    expect(result.body).toContain('<script nonce="async-nonce">');
  });

  it("renders the fallback without traversing deferred descendants in sync mode", () => {
    const pending = Promise.resolve();
    const result = renderToServer(
      () => createSSRAsync(
        () => [createSSRText("Loading")],
        () => {
          const content = createSSRNode("section");
          content.appendChild(
            createSSRDeferred(
              () => [createSSRText("Ready")],
              [pending],
            ),
          );
          return [content];
        },
        [pending],
      ) as unknown as JSX.Element,
      "sync",
    );

    expect(result.body).toContain("Loading");
    expect(result.body).not.toContain("Ready");
    expect(result.body).not.toContain("<section>");
  });

  it("throws instead of silently omitting a suspended child from sync HTML", () => {
    const pending = Promise.resolve();
    const root = createSSRNode("main");
    const section = createSSRNode("section");
    let deferredChildRendered = false;

    const deferredNodes = resolveSSRChild(() => {
      deferredChildRendered = true;
      throw new NotReadyError(pending);
    });

    for (const node of deferredNodes) {
      section.appendChild(node);
    }
    root.appendChild(section);

    expect(() =>
      renderToServer(
        () => root as unknown as JSX.Element,
        "sync",
      ),
    ).toThrow(
      '[vynn]: Synchronous SSR encountered deferred async content. Wrap the suspending content in <Await> or use the "async" or "stream" render mode.',
    );
    expect(deferredChildRendered).toBe(false);
  });

  it("waits for async content in async mode", async () => {
    const result = await renderToServer(
      () => createSSRAsync(
        () => [createSSRText("Loading")],
        () => [createSSRText("Ready")],
        [Promise.resolve()],
      ) as unknown as JSX.Element,
      "async",
    );

    expect(result.body).toContain("Ready");
    expect(result.body).not.toContain("Loading");
  });

  it("streams fallback HTML before the resolved boundary patch", async () => {
    const result = renderToServer(
      () => createSSRAsync(
        () => [createSSRText("Loading")],
        () => [createSSRText("Ready")],
        [Promise.resolve()],
      ) as unknown as JSX.Element,
      "stream",
    );

    const html = await readStream(result.body);

    expect(html).toContain("Loading");
    expect(html).toContain('<template data-patch="0">Ready</template>');
  });

  it("errors the stream when an async boundary fails without an error boundary", async () => {
    const failure = new Error("stream render failed");
    const result = renderToServer(
      () => createSSRAsync(
        () => [createSSRText("Loading")],
        () => {
          throw failure;
        },
        [Promise.reject(failure)],
      ) as unknown as JSX.Element,
      "stream",
    );

    await expect(readStream(result.body)).rejects.toThrow("stream render failed");
  });
});

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let html = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      html += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  return html + decoder.decode();
}
