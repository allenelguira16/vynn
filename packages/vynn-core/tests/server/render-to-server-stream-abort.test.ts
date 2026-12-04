import { describe, expect, it } from "vitest";

import { onDestroy } from "../../src/life-cycle/on-destroy";
import { renderToServer } from "../../src/server/render-to-server";
import {
  createSSRAsync,
  createSSRComment,
  createSSRNode,
  createSSRText,
} from "../../src/render/resolve-node";
import type { JSX } from "../../src/types/jsx";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
}

async function readInitialChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const result = await reader.read();
  expect(result.done).toBe(false);
  return new TextDecoder().decode(result.value);
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

describe("streaming SSR request lifecycle", () => {

  it("serializes nested server elements, comments, and adjacent text nodes", async () => {
    const root = createSSRNode("main");
    root.attributes.id = "streamed";
    root.appendChild(createSSRText("first"));
    root.appendChild(createSSRText("second"));
    root.appendChild(createSSRComment("stream marker"));

    const strong = createSSRNode("strong");
    strong.appendChild(createSSRText("nested"));
    root.appendChild(strong);

    const result = renderToServer(
      () => root as unknown as JSX.Element,
      "stream",
    );
    const reader = result.body.getReader();
    const initial = await readInitialChunk(reader);

    expect(initial).toContain('<main id="streamed">');
    expect(initial).toContain("first");
    expect(initial).toContain("second");
    expect(initial).toContain("<!--stream marker-->");
    expect(initial).toContain("<strong>nested</strong>");
    expect(initial.indexOf("first")).toBeLessThan(initial.indexOf("second"));
    expect(initial.indexOf("second")).toBeLessThan(initial.indexOf("stream marker"));

    await reader.cancel();
  });

  it("rejects before rendering when the request is already aborted", async () => {
    const abort = new AbortController();
    const reason = new Error("request already closed");
    abort.abort(reason);
    let renderCalls = 0;

    const result = renderToServer(
      () => {
        renderCalls++;
        return createSSRText("must not render") as unknown as JSX.Element;
      },
      "stream",
      new Request("https://app.test/", { signal: abort.signal }),
    );

    const reader = result.body.getReader();

    await expect(reader.read()).rejects.toBe(reason);
    expect(renderCalls).toBe(0);
  });

  it("fails an active stream and disposes its owner when the request aborts", async () => {
    const pending = createDeferred();
    const abort = new AbortController();
    const reason = new Error("client disconnected");
    let ownerDisposals = 0;

    const result = renderToServer(
      () => {
        onDestroy(() => {
          ownerDisposals++;
        });

        return createSSRAsync(
          () => [createSSRText("Waiting for data")],
          () => [createSSRText("Data arrived")],
          [pending.promise],
        ) as unknown as JSX.Element;
      },
      "stream",
      new Request("https://app.test/", { signal: abort.signal }),
    );

    const reader = result.body.getReader();
    const initial = await readInitialChunk(reader);
    expect(initial).toContain("Waiting for data");

    abort.abort(reason);

    await expect(reader.read()).rejects.toBe(reason);
    expect(ownerDisposals).toBe(1);

    pending.resolve();
    await flushPromises();

    expect(ownerDisposals).toBe(1);
  });

  it("disposes the render owner when the consumer cancels a pending stream", async () => {
    const pending = createDeferred();
    let ownerDisposals = 0;

    const result = renderToServer(
      () => {
        onDestroy(() => {
          ownerDisposals++;
        });

        return createSSRAsync(
          () => [createSSRText("Waiting before cancellation")],
          () => [createSSRText("Late result")],
          [pending.promise],
        ) as unknown as JSX.Element;
      },
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readInitialChunk(reader);
    expect(initial).toContain("Waiting before cancellation");

    await reader.cancel("navigation");
    expect(ownerDisposals).toBe(1);

    pending.reject(new Error("late async failure"));
    await flushPromises();

    expect(ownerDisposals).toBe(1);
  });
});
