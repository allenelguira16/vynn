import { describe, expect, it } from "vitest";

import { Await, $state, $store } from "vynn";
import type { JSX } from "vynn";
import {
  $attr,
  $insert,
  createSSRNode,
  FALLBACK_END_SSR_MARKER,
  FALLBACK_START_SSR_MARKER,
} from "@vynn/render";
import { renderToServer } from "@vynn/server";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const result = await reader.read();
  expect(result.done).toBe(false);
  return new TextDecoder().decode(result.value);
}

async function readUntilClosed(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  let result = await reader.read();
  while (!result.done) result = await reader.read();
}

describe("components/Await server rendering", () => {
  it("renders children immediately when they do not suspend", async () => {
    const result = await renderToServer(
      () => Await({
        fallback: "Loading",
        children: "Ready",
      }),
      "string",
    );

    expect(result.body).toBe("Ready");
  });

  it("streams its fallback while a child host element reads a pending state", async () => {
    const deferred = createDeferred<string>();

    const App = () => {
      const message = $state(() => deferred.promise);

      return Await({
        fallback: "Loading message",
        children: (() => {
          const element = createSSRNode("div");
          $insert(element as unknown as Element, () => message.value);
          return element as unknown as JSX.Element;
        }) as unknown as JSX.Element,
      });
    };

    const result = renderToServer(App, "stream");
    const reader = result.body.getReader();

    const initial = await readChunk(reader);
    expect(initial).toContain(
      `<!--${FALLBACK_START_SSR_MARKER}:0-->Loading message<!--${FALLBACK_END_SSR_MARKER}:0-->`,
    );
    expect(initial).not.toContain("Loaded message");

    deferred.resolve("Loaded message");
    const patch = await readChunk(reader);
    expect(patch).toContain('<template data-patch="0"><div>Loaded message</div></template>');
    await readUntilClosed(reader);
  });

  it("streams its fallback when a child host attribute reads a pending state", async () => {
    const deferred = createDeferred<string>();

    const App = () => {
      const message = $state(() => deferred.promise);

      return Await({
        fallback: "Loading input",
        children: (() => {
          const input = createSSRNode("input");
          $attr(input as unknown as Element, "value", () => message.value);
          return input as unknown as JSX.Element;
        }) as unknown as JSX.Element,
      });
    };

    const result = renderToServer(App, "stream");
    const reader = result.body.getReader();

    const initial = await readChunk(reader);
    expect(initial).toContain(
      `<!--${FALLBACK_START_SSR_MARKER}:0-->Loading input<!--${FALLBACK_END_SSR_MARKER}:0-->`,
    );

    deferred.resolve("Loaded input");
    const patch = await readChunk(reader);
    expect(patch).toContain('<template data-patch="0"><input value="Loaded input"></template>');
    await readUntilClosed(reader);
  });

  it("streams its fallback while an async store is pending", async () => {
    const deferred = createDeferred<{ message: string }>();

    const App = () => {
      const store = $store(() => deferred.promise);

      return Await({
        fallback: "Loading store",
        children: (() => {
          const element = createSSRNode("div");
          $insert(element as unknown as Element, () => store.message);
          return element as unknown as JSX.Element;
        }) as unknown as JSX.Element,
      });
    };

    const result = renderToServer(App, "stream");
    const reader = result.body.getReader();

    const initial = await readChunk(reader);
    expect(initial).toContain(
      `<!--${FALLBACK_START_SSR_MARKER}:0-->Loading store<!--${FALLBACK_END_SSR_MARKER}:0-->`,
    );

    deferred.resolve({ message: "Loaded store" });
    const patch = await readChunk(reader);
    expect(patch).toContain('<template data-patch="0"><div>Loaded store</div></template>');
    await readUntilClosed(reader);
  });

  it("keeps nested Await fallbacks inside their own async boundary", async () => {
    const outer = createDeferred<string>();
    const inner = createDeferred<string>();

    const App = () => {
      const outerValue = $state(() => outer.promise);
      const innerValue = $state(() => inner.promise);

      return Await({
        fallback: "Outer loading",
        children: (() => [
          (() => {
            const element = createSSRNode("div");
            $insert(element as unknown as Element, () => outerValue.value);
            return element as unknown as JSX.Element;
          })(),
          Await({
            fallback: "Inner loading",
            children: (() => innerValue.value) as unknown as JSX.Element,
          }),
        ]) as unknown as JSX.Element,
      });
    };

    const result = renderToServer(App, "stream");
    const reader = result.body.getReader();

    const initial = await readChunk(reader);
    expect(initial).toContain("Outer loading");
    expect(initial).not.toContain("Inner loading");
    expect(initial).not.toContain("Loaded outer");
    expect(initial).not.toContain("Loaded inner");

    outer.resolve("Loaded outer");
    const outerPatch = await readChunk(reader);
    expect(outerPatch).toContain('<template data-patch="0">');
    expect(outerPatch).toContain("Loaded outer");
    expect(outerPatch).toContain("Inner loading");

    inner.resolve("Loaded inner");
    const innerPatch = await readChunk(reader);
    expect(innerPatch).toContain('<template data-patch="1">Loaded inner</template>');

    await readUntilClosed(reader);
  });
});
