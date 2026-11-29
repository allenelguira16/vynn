import { describe, expect, it } from "vitest";

import { renderToServer } from "../../src/server/render-to-server";
import {
  createSSRAsync,
  createSSRNode,
  createSSRText,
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

  it("renders the fallback for async content in sync mode", () => {
    const result = renderToServer(
      () => createSSRAsync(
        () => [createSSRText("Loading")],
        () => [createSSRText("Ready")],
        [Promise.resolve()],
      ) as unknown as JSX.Element,
      "sync",
    );

    expect(result.body).toContain("Loading");
    expect(result.body).not.toContain("Ready");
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
    expect(html).toContain('<template id="0">Ready</template>');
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
