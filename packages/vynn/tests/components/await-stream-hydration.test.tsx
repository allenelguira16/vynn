// @vitest-environment jsdom

// @ts-expect-error jsdom is a test-only dependency without bundled TypeScript declarations.
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { renderToServer } from "@vynn/server";
import {
  APPLY_PATCH_SSR_KEY,
  createSSRAsync,
  createSSRText,
  $text,
} from "@vynn/render";
import type { JSX } from "vynn";

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<string> {
  const result = await reader.read();
  expect(result.done).toBe(false);
  return new TextDecoder().decode(result.value);
}

async function readUntilClosed(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<void> {
  let result = await reader.read();
  while (!result.done) result = await reader.read();
}

describe("streamed Await hydration handoff", () => {
  it("hydrates the DOM after executing the server's async patch runtime", async () => {
    const pending = createDeferred();
    const result = renderToServer(
      () =>
        createSSRAsync(
          () => [createSSRText("Stream loading")],
          () => [createSSRText("Stream resolved")],
          [pending.promise],
        ) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);
    const runtime = initial.match(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/)?.[1];
    expect(runtime).toBeDefined();

    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      runScripts: "dangerously",
      pretendToBeVisual: true,
    });
    const document = dom.window.document;
    const host = document.createElement("div");
    document.body.append(host);
    host.innerHTML = initial.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, "");

    const runtimeScript = document.createElement("script");
    runtimeScript.textContent = runtime!;
    document.head.append(runtimeScript);

    pending.resolve();
    const patch = await readChunk(reader);
    const stagedPatch = document.createElement("template");
    stagedPatch.innerHTML = patch;
    const patchTemplate = stagedPatch.content.querySelector('template[data-patch="0"]');
    expect(patchTemplate).not.toBeNull();
    host.append(patchTemplate!);

    const applyPatch = Reflect.get(dom.window, APPLY_PATCH_SSR_KEY) as (id: number) => void;
    applyPatch(0);

    const serverText = host.firstChild as Text;
    expect(serverText.data).toBe("Stream resolved");
    expect(host.childNodes).toHaveLength(1);

    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("Node", dom.window.Node);
    vi.stubGlobal("Element", dom.window.Element);
    vi.stubGlobal("Document", dom.window.Document);
    vi.stubGlobal("DocumentFragment", dom.window.DocumentFragment);
    vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
    vi.stubGlobal("Text", dom.window.Text);
    vi.stubGlobal("Comment", dom.window.Comment);
    vi.stubGlobal("NodeFilter", dom.window.NodeFilter);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const unmount = hydrateToDOM(() => $text("Stream resolved"), host);

      expect(host.firstChild).toBe(serverText);
      expect(host.textContent).toBe("Stream resolved");
      expect(warn).not.toHaveBeenCalled();

      unmount();

      expect(host.childNodes).toHaveLength(0);
      expect(serverText.parentNode).toBeNull();
    } finally {
      warn.mockRestore();
      vi.unstubAllGlobals();
      await readUntilClosed(reader);
      dom.window.close();
    }
  });
});
