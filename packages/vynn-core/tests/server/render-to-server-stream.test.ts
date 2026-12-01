// @ts-expect-error jsdom is a test-only dependency without bundled TypeScript declarations.
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import { Catch } from "../../src/components/catch";
import {
  APPLY_PATCH_SSR_KEY,
  FALLBACK_END_SSR_MARKER,
  FALLBACK_START_SSR_MARKER,
} from "../../src/const";
import { $registerHead } from "../../src/render/head-runtime";
import { renderToServer } from "../../src/server/render-to-server";
import { getRequestContext } from "../../src/runtime/server/function-context";
import {
  createSSRAsync,
  createSSRDeferred,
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

  while (!result.done) {
    result = await reader.read();
  }
}

describe("server streaming SSR boundaries", () => {
  it("emits sibling patches in the order their promises resolve", async () => {
    const first = createDeferred();
    const second = createDeferred();

    const result = renderToServer(
      () => [
        createSSRAsync(
          () => [createSSRText("First loading")],
          () => [createSSRText("First ready")],
          [first.promise],
        ),
        createSSRAsync(
          () => [createSSRText("Second loading")],
          () => [createSSRText("Second ready")],
          [second.promise],
        ),
      ] as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("First loading");
    expect(initial).toContain("Second loading");

    second.resolve();
    const secondPatch = await readChunk(reader);
    expect(secondPatch).toContain('<template data-patch="1">Second ready</template>');

    first.resolve();
    const firstPatch = await readChunk(reader);
    expect(firstPatch).toContain('<template data-patch="0">First ready</template>');

    await readUntilClosed(reader);
  });

  it("applies the request CSP nonce to streamed runtime, boundary, and head scripts", async () => {
    const pending = createDeferred();

    const result = renderToServer(
      () => {
        getRequestContext().response.nonce = "stream-nonce";
        return createSSRAsync(
          () => [createSSRText("Nonce loading")],
          () => {
            $registerHead("title", { children: "Nonce title" });
            return [createSSRText("Nonce ready")];
          },
          [pending.promise],
        ) as unknown as JSX.Element;
      },
      "stream",
      new Request("https://app.test/"),
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);
    expect(initial).toContain('<script nonce="stream-nonce">');
    expect(initial).toContain("Nonce loading");

    pending.resolve();
    const contentPatch = await readChunk(reader);
    expect(contentPatch).toContain('<template data-patch="0">Nonce ready</template>');
    expect(contentPatch).toContain('<script nonce="stream-nonce">');

    const headPatch = await readChunk(reader);
    expect(headPatch).toContain("Nonce title");
    expect(headPatch).toContain('<script nonce="stream-nonce">');

    await readUntilClosed(reader);
  });

  it("adds a nonce to streamed Catch recovery scripts", async () => {
    const rejected = createDeferred();
    const result = renderToServer(
      () => {
        getRequestContext().response.nonce = "catch-nonce";
        return Catch({
          children: (() =>
            createSSRAsync(
              () => [createSSRText("Catch loading")],
              () => {
                throw new Error("child failed");
              },
              [rejected.promise],
            )) as unknown as JSX.Element,
          fallback: (error) =>
            createSSRText("Recovered: " + error.message) as unknown as JSX.Element,
        }) as unknown as JSX.Element;
      },
      "stream",
      new Request("https://app.test/"),
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);
    expect(initial).toContain('<script nonce="catch-nonce">');

    rejected.reject(new Error("child failed"));
    const patch = await readChunk(reader);
    expect(patch).toContain("Recovered: child failed");
    expect(patch).toContain('<script nonce="catch-nonce">');

    await readUntilClosed(reader);
  });

  it("streams nested async boundaries as separate patches", async () => {
    const outer = createDeferred();
    const inner = createDeferred();

    const result = renderToServer(
      () =>
        createSSRAsync(
          () => [createSSRText("Outer loading")],
          () => [
            createSSRAsync(
              () => [createSSRText("Inner loading")],
              () => [createSSRText("Inner ready")],
              [inner.promise],
            ),
          ],
          [outer.promise],
        ) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("Outer loading");
    expect(initial).not.toContain("Inner loading");

    outer.resolve();
    const outerPatch = await readChunk(reader);

    expect(outerPatch).toContain('<template data-patch="0">');
    expect(outerPatch).toContain("Inner loading");

    inner.resolve();
    const innerPatch = await readChunk(reader);

    expect(innerPatch).toContain('<template data-patch="1">Inner ready</template>');

    await readUntilClosed(reader);
  });

  it("streams a Catch fallback when an async child fails", async () => {
    const failure = new Error("async child failed");
    const rejected = createDeferred();

    const result = renderToServer(
      () =>
        Catch({
          children: (() =>
            createSSRAsync(
              () => [createSSRText("Still loading")],
              () => {
                throw failure;
              },
              [rejected.promise],
            )) as unknown as JSX.Element,
          fallback: (error) =>
            createSSRText("Recovered: " + error.message) as unknown as JSX.Element,
        }) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("Still loading");
    expect(initial).toContain("<!--eb:0-->");

    rejected.reject(failure);
    const fallbackPatch = await readChunk(reader);

    expect(fallbackPatch).toContain('<template data-patch="eb-0">');
    expect(fallbackPatch).toContain("Recovered: async child failed");

    await readUntilClosed(reader);
  });

  it("routes async failures to the nearest nested Catch boundary", async () => {
    const failure = new Error("inner boundary failed");
    const rejected = createDeferred();

    const result = renderToServer(
      () =>
        Catch({
          children: (() =>
            Catch({
              children: (() =>
                createSSRAsync(
                  () => [createSSRText("Nested loading")],
                  () => {
                    throw failure;
                  },
                  [rejected.promise],
                )) as unknown as JSX.Element,
              fallback: (error) =>
                createSSRText("Inner recovery: " + error.message) as unknown as JSX.Element,
            })) as unknown as JSX.Element,
          fallback: (error) =>
            createSSRText("Outer recovery: " + error.message) as unknown as JSX.Element,
        }) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("<!--eb:0-->");
    expect(initial).toContain("<!--eb:1-->");
    expect(initial).toContain("Nested loading");

    rejected.reject(failure);
    const fallbackPatch = await readChunk(reader);

    expect(fallbackPatch).toContain('<template data-patch="eb-1">');
    expect(fallbackPatch).toContain("Inner recovery: inner boundary failed");
    expect(fallbackPatch).not.toContain("Outer recovery:");

    await readUntilClosed(reader);
  });

  it("updates the document head when an async boundary resolves", async () => {
    const pending = createDeferred();

    const result = renderToServer(
      () =>
        createSSRAsync(
          () => [createSSRText("Loading content")],
          () => {
            $registerHead("title", { children: "Loaded title" });
            return [createSSRText("Loaded content")];
          },
          [pending.promise],
        ) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("Loading content");
    expect(initial).not.toContain("Loaded title");

    pending.resolve();
    const contentPatch = await readChunk(reader);

    expect(contentPatch).toContain('<template data-patch="0">Loaded content</template>');

    const headPatch = await readChunk(reader);

    expect(headPatch).toContain("Loaded title");
    expect(headPatch).toContain("\\u003ctitle");

    await readUntilClosed(reader);
  });

  it("continues rendering after a non-blocking deferred promise rejects", async () => {
    const pending = createDeferred();

    const result = renderToServer(
      () =>
        createSSRDeferred(
          () => [createSSRText("Rendered after rejection")],
          [pending.promise],
        ) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();

    pending.reject(new Error("non-blocking work failed"));
    const initial = await readChunk(reader);

    expect(initial).toContain("Rendered after rejection");
    await readUntilClosed(reader);
  });

  it("fails the stream when blocking deferred work rejects", async () => {
    const failure = new Error("blocking work failed");
    const pending = createDeferred();

    const result = renderToServer(
      () =>
        createSSRDeferred(
          () => [createSSRText("This should not render")],
          [pending.promise],
          true,
        ) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();

    pending.reject(failure);
    await expect(reader.read()).rejects.toBe(failure);
  });

  it("streams a suspended fallback from a nested Catch boundary", async () => {
    const childFailure = createDeferred();
    const fallbackWork = createDeferred();

    const result = renderToServer(
      () =>
        Catch({
          children: (() =>
            Catch({
              children: (() =>
                createSSRAsync(
                  () => [createSSRText("Nested loading")],
                  () => {
                    throw new Error("child failed");
                  },
                  [childFailure.promise],
                )) as unknown as JSX.Element,
              fallback: () =>
                createSSRAsync(
                  () => [createSSRText("Inner fallback loading")],
                  () => [createSSRText("Inner fallback ready")],
                  [fallbackWork.promise],
                ) as unknown as JSX.Element,
            })) as unknown as JSX.Element,
          fallback: (error) =>
            createSSRText("Outer recovery: " + error.message) as unknown as JSX.Element,
        }) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("Nested loading");
    expect(initial).toContain("<!--eb:0-->");
    expect(initial).toContain("<!--eb:1-->");

    childFailure.reject(new Error("child failed"));
    const innerFallback = await readChunk(reader);

    expect(innerFallback).toContain('<template data-patch="eb-1">');
    expect(innerFallback).toContain("Inner fallback loading");
    expect(innerFallback).not.toContain("Inner fallback ready");

    fallbackWork.resolve();
    const resolvedFallback = await readChunk(reader);

    expect(resolvedFallback).toContain('<template data-patch="1">Inner fallback ready</template>');
    expect(resolvedFallback).not.toContain("Outer recovery:");

    await readUntilClosed(reader);
  });


  it("does not confuse application templates with streamed patch templates", async () => {
    const pending = createDeferred();
    const result = renderToServer(
      () =>
        createSSRAsync(
          () => [createSSRText("Collision loading")],
          () => [createSSRText("Collision ready")],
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
    });
    const document = dom.window.document;
    const userTemplate = document.createElement("template");
    userTemplate.id = "0";
    userTemplate.innerHTML = "Application-owned template";
    document.body.append(userTemplate);

    const start = document.createComment(`${FALLBACK_START_SSR_MARKER}:0`);
    const fallback = document.createTextNode("Collision loading");
    const end = document.createComment(`${FALLBACK_END_SSR_MARKER}:0`);
    document.body.append(start, fallback, end);

    const runtimeScript = document.createElement("script");
    runtimeScript.textContent = runtime!;
    document.head.append(runtimeScript);

    pending.resolve();
    const patch = await readChunk(reader);
    const stagedPatch = document.createElement("template");
    stagedPatch.innerHTML = patch;
    const patchTemplate = stagedPatch.content.querySelector(
      'template[data-patch="0"]',
    );
    expect(patchTemplate).not.toBeNull();
    document.body.append(patchTemplate!);

    const applyPatch = Reflect.get(dom.window, APPLY_PATCH_SSR_KEY) as (id: number) => void;
    applyPatch(0);

    expect(document.body.textContent).toContain("Collision ready");
    expect(userTemplate.isConnected).toBe(true);
    expect(userTemplate.id).toBe("0");
    expect(userTemplate.innerHTML).toBe("Application-owned template");

    await readUntilClosed(reader);
    dom.window.close();
  });

  it("routes a rejected async fallback to its parent Catch boundary", async () => {
    const childFailure = createDeferred();
    const fallbackFailure = createDeferred();

    const result = renderToServer(
      () =>
        Catch({
          children: (() =>
            Catch({
              children: (() =>
                createSSRAsync(
                  () => [createSSRText("Nested loading")],
                  () => {
                    throw new Error("child failed");
                  },
                  [childFailure.promise],
                )) as unknown as JSX.Element,
              fallback: () =>
                createSSRAsync(
                  () => [createSSRText("Inner fallback loading")],
                  () => {
                    throw new Error("fallback failed");
                  },
                  [fallbackFailure.promise],
                ) as unknown as JSX.Element,
            })) as unknown as JSX.Element,
          fallback: (error) =>
            createSSRText("Outer recovery: " + error.message) as unknown as JSX.Element,
        }) as unknown as JSX.Element,
      "stream",
    );

    const reader = result.body.getReader();
    const initial = await readChunk(reader);

    expect(initial).toContain("Nested loading");

    childFailure.reject(new Error("child failed"));
    const innerFallback = await readChunk(reader);

    expect(innerFallback).toContain('<template data-patch="eb-1">');
    expect(innerFallback).toContain("Inner fallback loading");

    fallbackFailure.reject(new Error("fallback failed"));
    const outerFallback = await readChunk(reader);

    expect(outerFallback).toContain('<template data-patch="eb-0">');
    expect(outerFallback).toContain("Outer recovery: fallback failed");

    await readUntilClosed(reader);
  });

});
