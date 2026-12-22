import { describe, expect, it, vi } from "vitest";
import { $state, getOwner, type Owner } from "@vynn-new/reactivity";
import { renderToString, renderValueToChunks, serializeAttributeValue, serializeSpreadAttributes } from "../src/ssr/serialize";
import { renderToStream } from "../src/ssr/stream";
import { createAsyncBoundaryScheduler, renderValueToAsyncChunks, type SSRStreamChunk } from "../src/ssr/async";
import { getCurrentRequestContext } from "../src/request/context";
import { renderToServer } from "../src/server";
import { Await } from "../src/components/await";
import { Catch } from "../src/components/catch";
import { ssrElement, ssrFragment, ssrText } from "../src/ssr/nodes";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function createAbortableDeferred<T>(signal: AbortSignal) {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const abort = () => reject(new Error("aborted"));
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return { promise, resolve };
}

describe("next server renderer", () => {
  it("serializes nested elements and escapes content", () => {
    const tree = ssrElement("main", { className: "page" }, [
      ssrElement("h1", {}, ssrText("<hello>")),
      " & ",
      42
    ]);
    expect(renderToString(tree)).toBe('<main class="page"><h1>&lt;hello&gt;</h1> &amp; 42</main>');
  });

  it("omits event props and unsafe URLs", () => {
    const tree = ssrElement("a", {
      href: "javascript:alert(1)",
      onClick: "not-serialized",
      title: "safe"
    }, "link");
    expect(renderToString(tree)).toBe('<a title="safe">link</a>');
  });

  it("serializes void elements without closing tags", () => {
    expect(renderToString(ssrElement("input", { disabled: true, value: "x" })))
      .toBe('<input disabled="" value="x">');
  });

  it("supports fragments and nested arrays", () => {
    expect(renderToString(ssrFragment("a", ["b", ["c"]]))).toBe("abc");
  });


  it("serializes directly generated server chunks", () => {
    function* render() {
      yield "<p>";
      yield* renderValueToChunks("<safe>");
      yield "</p>";
    }
    expect(renderToString(render())).toBe("<p>&lt;safe&gt;</p>");
  });

  it("serializes dynamic attributes and spread props with the same safety rules", () => {
    expect(serializeAttributeValue("href", "javascript:alert(1)")).toBe("");
    expect(serializeAttributeValue("xlink:href", "javascript:alert(1)")).toBe("");
    expect(serializeAttributeValue("xlink:href", "https://example.test/icon.svg"))
      .toBe(' xlink:href="https://example.test/icon.svg"');
    expect(serializeAttributeValue("title", "hello & world")).toBe(' title="hello &amp; world"');
    expect(serializeSpreadAttributes({
      title: "safe",
      onclick: "alert(1)",
      href: "javascript:alert(1)",
      disabled: true
    })).toBe(' title="safe" disabled=""');
  });

  it("streams compiler-generated chunks without building an SSR node tree", async () => {
    function* render() {
      yield "<strong>";
      yield* renderValueToChunks("chunk");
      yield "</strong>";
    }
    const response = renderToStream(render(), { chunkSize: 1024 });
    const reader = response.getReader();
    const chunks: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(new TextDecoder().decode(next.value));
    }
    expect(chunks.join("")).toBe("<strong>chunk</strong>");
  });


  it("re-enters request context and disposes the root Owner for string rendering", async () => {
    const request = new Request("https://example.test/string");
    const captured = { owner: null as Owner | null };

    function* App() {
      const owner = getOwner();
      captured.owner = owner;
      const context = getCurrentRequestContext();
      if (!context || !owner) throw new Error("Missing server render context.");
      context.response.status = 207;
      yield "<p>";
      yield context.request.url;
      yield "</p>";
    }

    const result = await renderToServer(App, "string", request);
    expect(result.body).toBe("<!--vynn-root--><p>https://example.test/string</p><!--/vynn-root-->");
    expect(result.response?.status).toBe(207);
    expect(captured.owner?.disposed).toBe(true);
  });

  it("re-enters request and Owner context for lazy streaming pulls", async () => {
    const request = new Request("https://example.test/stream");
    const captured = { owner: null as Owner | null };

    function* App() {
      const owner = getOwner();
      captured.owner = owner;
      yield "<p>";
      yield getCurrentRequestContext()?.request.url ?? "missing-context";
      yield owner ? "owner-active" : "missing-owner";
      yield "</p>";
    }

    const result = renderToServer(App, "stream", request);
    const reader = result.body.getReader();
    const chunks: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(new TextDecoder().decode(next.value));
    }

    const html = chunks.join("");
    expect(html).toContain("data-vynn-async-bootstrap");
    expect(html).toContain("<!--vynn-root--><p>https://example.test/streamowner-active</p><!--/vynn-root-->");
    expect(html).toContain("data-vynn-async-complete");
    expect(captured.owner?.disposed).toBe(true);
  });

  it("disposes the render Owner when a generated stream is cancelled", async () => {
    const captured = { owner: null as Owner | null };
    let finalized = false;

    function* App() {
      const owner = getOwner();
      captured.owner = owner;
      try {
        while (true) yield "x".repeat(16_384);
      } finally {
        finalized = true;
      }
    }

    const result = renderToServer(App, "stream", new Request("https://example.test/cancel"));
    const reader = result.body.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await reader.cancel();

    expect(finalized).toBe(true);
    expect(captured.owner?.disposed).toBe(true);
  });


  it("cancels a boundary drain while its async task is unresolved", async () => {
    const scheduler = createAsyncBoundaryScheduler(operation => operation());
    scheduler.enqueue(() => new Promise<string>(() => undefined));

    const iterator = scheduler.drain()[Symbol.asyncIterator]();
    const pending = iterator.next();
    await Promise.resolve();
    scheduler.cancel();

    const result = await Promise.race([
      pending,
      new Promise<"timeout">(resolve => setTimeout(() => resolve("timeout"), 250))
    ]);
    expect(result).toEqual({ done: true, value: undefined });
    expect(result).not.toBe("timeout");
  });

  it("wraps string SSR output in root hydration markers", async () => {
    const result = await renderToServer(
      () => ssrElement("main", {}, "hello"),
      "string",
      new Request("https://example.test/root")
    );
    expect(result.body.startsWith("<!--vynn-root-->")).toBe(true);
    expect(result.body.endsWith("<!--/vynn-root-->")).toBe(true);
    expect(result.body).toContain("<main>hello</main>");
  });


  it("streams Await fallback before its async value resolves, then emits a patch", async () => {
    let resolve!: (value: string) => void;
    const promise = new Promise<string>(done => { resolve = done; });
    const result = renderToServer(
      () => Await({
        value: promise,
        fallback: ssrElement("span", {}, "waiting"),
        children: ({ result: value }) => ssrElement("strong", {}, value)
      }),
      "stream",
      new Request("https://example.test/await-stream")
    );

    const reader = result.body.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    const firstChunk = new TextDecoder().decode(first.value);
    expect(firstChunk).toContain("<!--vynn:async-");
    expect(firstChunk).toContain("<span>waiting</span>");
    // The shell must be complete and hydratable before the async value settles.
    expect(firstChunk).toContain("<!--/vynn-root-->");
    expect(firstChunk).not.toMatch(/<template[^>]*data-vynn-async-patch=/);

    resolve("resolved");
    const remaining: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      remaining.push(new TextDecoder().decode(next.value));
    }
    const tail = remaining.join("");
    expect(tail).toContain('data-vynn-async-patch="async-');
    expect(tail).toContain("data-vynn-async-value=");
    expect(tail).toContain("<strong>resolved</strong>");
  });

  it("streams nested Await boundaries independently after the parent patch", async () => {
    let resolveOuter!: (value: string) => void;
    let resolveInner!: (value: string) => void;
    const outer = new Promise<string>(resolve => { resolveOuter = resolve; });
    const inner = new Promise<string>(resolve => { resolveInner = resolve; });

    const result = renderToServer(
      () => Await({
        value: outer,
        fallback: "outer loading",
        children: () => Await({
          value: inner,
          fallback: ssrElement("i", {}, "inner loading"),
          children: ({ result: value }) => ssrElement("strong", {}, value)
        })
      }),
      "stream",
      new Request("https://example.test/nested-await")
    );

    const reader = result.body.getReader();
    const decoder = new TextDecoder();
    const shell = await reader.read();
    const shellHTML = decoder.decode(shell.value);
    expect(shellHTML).toContain("<!--/vynn-root-->");
    expect(shellHTML).toContain("outer loading");

    resolveOuter("outer resolved");
    const parentPatch = await reader.read();
    const parentHTML = decoder.decode(parentPatch.value);
    expect(parentHTML).toContain('data-vynn-async-patch="async-');
    expect(parentHTML).toContain("inner loading");
    expect(parentHTML).toContain("<!--vynn:async-");

    resolveInner("inner resolved");
    const nestedPatch = await reader.read();
    const nestedHTML = decoder.decode(nestedPatch.value);
    expect(nestedHTML).toContain('data-vynn-async-patch="async-');
    expect(nestedHTML).toContain("data-vynn-async-value=");
    expect(nestedHTML).toContain("<strong>inner resolved</strong>");

    const completion = await reader.read();
    expect(completion.done).toBe(false);
    expect(decoder.decode(completion.value)).toContain("data-vynn-async-complete");

    const done = await reader.read();
    expect(done.done).toBe(true);
  });

  it("streams nested Await boundaries for pending reactive child reads", async () => {
    const outer = createDeferred<number>();
    const inner = createDeferred<number>();

    const App = () => {
      const refresh = $state(0);
      const count = $state(async () => {
        refresh.value;
        await outer.promise;
        return 0;
      });
      const count2 = $state(async () => {
        refresh.value;
        await inner.promise;
        return 2;
      });

      const children: AsyncIterable<SSRStreamChunk> = {
        [Symbol.asyncIterator]: () => (async function* () {
          yield "<div>Count: ";
          yield* renderValueToAsyncChunks(count.value);
          yield "</div>";
          yield* renderValueToAsyncChunks(Await({
            fallback: "Count2: -",
            children: {
              [Symbol.asyncIterator]: () => (async function* () {
                yield "<div>Count2: ";
                yield* renderValueToAsyncChunks(count2.value);
                yield "</div>";
              })()
            }
          }));
        })()
      };

      return Await({ fallback: "Count: -", children });
    };

    const result = renderToServer(
      App,
      "stream",
      new Request("https://example.test/await-nested-reactive-reads")
    );
    const reader = result.body.getReader();
    const decoder = new TextDecoder();

    const shell = await reader.read();
    expect(shell.done).toBe(false);
    const shellHTML = decoder.decode(shell.value);
    expect(shellHTML).toContain("data-vynn-async-bootstrap");
    expect(shellHTML.indexOf("data-vynn-async-bootstrap")).toBeLessThan(shellHTML.indexOf("<!--vynn-root-->"));
    expect(shellHTML).toContain("Count: -");
    expect(shellHTML).not.toContain("Count2: -");

    outer.resolve(0);
    const parentPatch = await reader.read();
    expect(parentPatch.done).toBe(false);
    const parentHTML = decoder.decode(parentPatch.value);
    const parentId = parentHTML.match(/data-vynn-async-patch="([^"]+)"/)?.[1];
    const nestedId = parentHTML.match(/<!--vynn:(async-[^:]+)-->\s*Count2: -/)?.[1];
    expect(parentId).toBeTruthy();
    expect(nestedId).toBeTruthy();
    expect(nestedId).not.toBe(parentId);
    expect(parentHTML).toContain("<div>Count: 0</div>");
    expect(parentHTML).toContain("Count2: -");

    inner.resolve(2);
    const nestedPatch = await reader.read();
    expect(nestedPatch.done).toBe(false);
    const nestedHTML = decoder.decode(nestedPatch.value);
    expect(nestedHTML).toContain('data-vynn-async-patch="' + nestedId + '"');
    expect(nestedHTML).toContain("<div>Count2: 2</div>");

    const hydration = await reader.read();
    expect(hydration.done).toBe(false);
    const hydrationHTML = decoder.decode(hydration.value);
    expect(hydrationHTML).toContain("data-vynn-async-complete");
    const payloadMatch = hydrationHTML.match(/window\.\$AD=(\{[\s\S]*?\});document\.currentScript\.remove\(\);/);
    expect(payloadMatch).not.toBeNull();
    expect(Object.values(JSON.parse(payloadMatch![1]!))).toEqual(expect.arrayContaining([0, 2]));
    expect((await reader.read()).done).toBe(true);
  });

  it("streams only the newest nested async result after repeated refreshes", async () => {
    const countRuns = new Map<number, ReturnType<typeof createAbortableDeferred<number>>>();
    const count2Runs = new Map<number, ReturnType<typeof createAbortableDeferred<number>>>();
    let refresh!: { value: number };
    let count!: { readonly value: number };
    let count2!: { readonly value: number };

    const App = () => {
      // Resources must be created under the server render Owner so they get
      // stable SSR identities and participate in the hydration snapshot.
      refresh = $state(0);
      count = $state(async (signal) => {
        const version = refresh.value;
        const work = createAbortableDeferred<number>(signal);
        countRuns.set(version, work);
        return work.promise;
      });
      count2 = $state(async (signal) => {
        const version = refresh.value;
        const work = createAbortableDeferred<number>(signal);
        count2Runs.set(version, work);
        return work.promise;
      });

      const children: AsyncIterable<SSRStreamChunk> = {
        [Symbol.asyncIterator]: () => (async function* () {
          yield "<div>Count: ";
          yield* renderValueToAsyncChunks(count.value);
          yield "</div>";
          yield* renderValueToAsyncChunks(Await({
            fallback: "Count2: -",
            children: {
              [Symbol.asyncIterator]: () => (async function* () {
                yield "<strong>Count2: ";
                yield* renderValueToAsyncChunks(count2.value);
                yield "</strong>";
              })()
            }
          }));
        })()
      };

      return Await({ fallback: "Count: -", children });
    };

    const response = renderToServer(
      App,
      "stream",
      new Request("https://example.test/await-nested-repeated-refresh")
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    const shell = await reader.read();
    expect(shell.done).toBe(false);
    expect(decoder.decode(shell.value)).toContain("Count: -");
    expect(countRuns.has(0)).toBe(true);

    // Supersede the shell's first load. Its abort wakes the Await collector,
    // which must re-read and subscribe to the newest resource Promise.
    refresh.value = 1;
    await vi.waitFor(() => expect(countRuns.has(1)).toBe(true));
    countRuns.get(1)!.resolve(10);

    const parentPatch = await reader.read();
    expect(parentPatch.done).toBe(false);
    const parentHTML = decoder.decode(parentPatch.value);
    const nestedId = parentHTML.match(/<!--vynn:(async-[^:]+)-->\s*Count2: -/)?.[1];
    expect(nestedId).toBeTruthy();
    expect(parentHTML).toContain("<div>Count: 10</div>");
    expect(parentHTML).toContain("Count2: -");
    expect(count2Runs.has(1)).toBe(true);

    // The inner boundary is now waiting on version 1. Refreshing again must
    // supersede both the committed outer resource and the pending inner load.
    const nextChunk = reader.read();
    refresh.value = 2;
    await vi.waitFor(() => expect(countRuns.has(2)).toBe(true));
    countRuns.get(2)!.resolve(20);
    await vi.waitFor(() => expect(count2Runs.has(2)).toBe(true));

    const noStalePatch = await Promise.race([
      nextChunk.then(value => ({ kind: "chunk" as const, value })),
      new Promise<{ kind: "timeout" }>(resolve => setTimeout(() => resolve({ kind: "timeout" }), 25))
    ]);
    expect(noStalePatch.kind).toBe("timeout");

    // The cancelled version-1 inner Promise must not produce a patch. Only
    // version 2 is allowed to resolve the nested Await boundary.
    count2Runs.get(2)!.resolve(400);
    const nestedPatch = noStalePatch.kind === "chunk" ? noStalePatch.value : await nextChunk;
    expect(nestedPatch.done).toBe(false);
    const nestedHTML = decoder.decode(nestedPatch.value);
    expect(nestedHTML).toContain('data-vynn-async-patch="' + nestedId + '"');
    expect(nestedHTML).toContain("<strong>Count2: 400</strong>");
    expect(nestedHTML).not.toContain("Count2: 200");

    const hydration = await reader.read();
    expect(hydration.done).toBe(false);
    const hydrationHTML = decoder.decode(hydration.value);
    expect(hydrationHTML).toContain("data-vynn-async-complete");
    const payload = hydrationHTML.match(/window\.\$AD=(\{[\s\S]*?\});document\.currentScript\.remove\(\);/);
    expect(payload).not.toBeNull();
    expect(Object.values(JSON.parse(payload![1]!))).toEqual(expect.arrayContaining([20, 400]));
    expect((await reader.read()).done).toBe(true);
  });

  it("catches errors thrown while deferred Await children resume", async () => {
    const outer = createDeferred<number>();
    const inner = createDeferred<number>();

    const App = () => {
      const refresh = $state(0);
      const count = $state(async () => {
        refresh.value;
        await outer.promise;
        return 0;
      });
      const count2 = $state(async () => {
        refresh.value;
        await inner.promise;
        return 2;
      });

      const children: AsyncIterable<SSRStreamChunk> = {
        [Symbol.asyncIterator]: () => (async function* () {
          yield "<div>Count: ";
          yield* renderValueToAsyncChunks(count.value);
          yield "</div>";
          yield* renderValueToAsyncChunks(Await({
            fallback: "Count2: -",
            children: {
              [Symbol.asyncIterator]: () => (async function* () {
                yield "<div>Count2: ";
                yield* renderValueToAsyncChunks(count2.value);
                yield "</div>";
              })()
            }
          }));
          throw new Error("deferred child failure");
        })()
      };

      return Catch({
        fallback: ({ error }) => ssrElement(
          "strong",
          { id: "caught" },
          (error as Error).message
        ),
        children: () => Await({ fallback: "Count: -", children })
      });
    };

    const response = renderToServer(
      App,
      "stream",
      new Request("https://example.test/catch-deferred-await")
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    const shell = await reader.read();
    expect(shell.done).toBe(false);
    const shellHTML = decoder.decode(shell.value);
    expect(shellHTML).toContain("Count: -");
    expect(shellHTML).toContain("<!--/vynn-root-->");

    outer.resolve(0);
    const caughtPatch = await reader.read();
    expect(caughtPatch.done).toBe(false);
    const caughtHTML = decoder.decode(caughtPatch.value);
    expect(caughtHTML).toContain('data-vynn-async-patch="async-');
    expect(caughtHTML).toContain('data-vynn-async-kind="caught"');
    expect(caughtHTML).toContain("data-vynn-async-value=");
    expect(caughtHTML).toContain('<strong id="caught">deferred child failure</strong>');

    inner.resolve(2);
    const remaining: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      remaining.push(decoder.decode(next.value));
    }
    expect(remaining.join("")).toContain("data-vynn-async-complete");
  });

  it("renders ordinary children when an awaited server value resolves", async () => {
    const result = await renderToServer(
      () => Await({
        value: Promise.resolve("finished"),
        fallback: "waiting",
        children: ssrElement("strong", {}, "static child")
      }),
      "string",
      new Request("https://example.test/await-static")
    );

    expect(result.body).toContain("<strong>static child</strong>");
  });

  it("renders Await patches into complete string output", async () => {
    const result = await renderToServer(
      () => Await({
        value: Promise.resolve("finished"),
        fallback: "waiting",
        children: ({ result: value }) => ssrElement("b", {}, value)
      }),
      "string",
      new Request("https://example.test/await-string")
    );
    expect(result.body).toContain("waiting");
    expect(result.body).toContain('data-vynn-async-patch="async-');
    expect(result.body).toContain('data-vynn-async-render-prop=""');
    expect(result.body).toContain("<b>finished</b>");
  });

  it("routes a rejected Await value to its local catch renderer", async () => {
    const result = await renderToServer(
      () => Await({
        value: Promise.reject(new Error("async failure")),
        fallback: "waiting",
        catch: error => ssrElement("strong", {}, (error as Error).message)
      }),
      "string",
      new Request("https://example.test/await-error")
    );
    expect(result.body).toContain("<strong>async failure</strong>");
    expect(result.body).toContain('data-vynn-async-patch="async-');
    expect(result.body).toContain('data-vynn-async-kind="error"');
    expect(result.body).toContain("data-vynn-async-value=");
  });
  it("escapes async hydration values before embedding them in an inline script", async () => {
    const result = await renderToServer(
      () => {
        const value = $state(async () => "</script><script>alert(1)</script>");
        return Await({
          fallback: "loading",
          children: {
            [Symbol.asyncIterator]: () => (async function* () {
              yield* renderValueToChunks(value.value);
            })()
          }
        });
      },
      "string",
      new Request("https://example.test/async-hydration-xss")
    );

    expect(result.body).toContain("window.$AD=");
    expect(result.body).not.toContain("</script><script>alert(1)</script>");
    expect(result.body).toContain("\\u003c/script\\u003e");
  });

  it("serializes unitless styles from camelCase, kebab-case, and prefixed names", () => {
    expect(serializeAttributeValue("style", {
      lineHeight: 1.25,
      "line-height": 1.5,
      aspectRatio: 1.75,
      order: 2,
      "-webkit-line-clamp": 3,
      opacity: 0.5,
      width: 12
    })).toBe(
      ' style="line-height:1.5;aspect-ratio:1.75;order:2;-webkit-line-clamp:3;opacity:0.5;width:12px"'
    );
  });


  it("streams Await fallback for a pending reactive read inside ordinary children", async () => {
    const deferred = createDeferred<number>();

    const App = () => {
      const refresh = $state(0);
      const count = $state(async () => {
        refresh.value;
        await deferred.promise;
        return 0;
      });
      const children: AsyncIterable<string> = {
        [Symbol.asyncIterator]: () => (async function* () {
          yield "Count: " + count.value;
        })()
      };

      return Await({ fallback: "Count: -", children });
    };

    const result = renderToServer(
      App,
      "stream",
      new Request("https://example.test/await-reactive-read")
    );
    const reader = result.body.getReader();
    const initial = await reader.read();
    expect(initial.done).toBe(false);
    const initialHTML = new TextDecoder().decode(initial.value);
    expect(initialHTML).toContain("Count: -");
    expect(initialHTML).not.toContain("Count: 0");
    expect(initialHTML).toContain("<!--/vynn-root-->");

    deferred.resolve(0);
    const patch = await reader.read();
    expect(patch.done).toBe(false);
    const patchHTML = new TextDecoder().decode(patch.value);
    expect(patchHTML).toContain('data-vynn-async-patch="async-');
    expect(patchHTML).toContain("Count: 0");

    const hydration = await reader.read();
    expect(hydration.done).toBe(false);
    const hydrationHTML = new TextDecoder().decode(hydration.value);
    const payloadMatch = hydrationHTML.match(/window\.\$AD=(\{[\s\S]*?\});document\.currentScript\.remove\(\);/);
    expect(payloadMatch).not.toBeNull();
    expect(Object.values(JSON.parse(payloadMatch![1]!))).toContain(0);

    const done = await reader.read();
    expect(done.done).toBe(true);
  });

  it("waits for later pending reads discovered while resolving Await children", async () => {
    const first = createDeferred<string>();
    const second = createDeferred<string>();

    const App = () => {
      const firstValue = $state(async () => first.promise);
      const secondValue = $state(async () => second.promise);
      const children: AsyncIterable<string> = {
        [Symbol.asyncIterator]: () => (async function* () {
          yield firstValue.value;
          yield ":";
          yield secondValue.value;
        })()
      };

      return Await({ fallback: "Loading both", children });
    };

    const result = renderToServer(
      App,
      "stream",
      new Request("https://example.test/await-multiple-reads")
    );
    const reader = result.body.getReader();
    const initial = await reader.read();
    expect(new TextDecoder().decode(initial.value)).toContain("Loading both");

    first.resolve("first");
    const pendingRead = reader.read();
    const noPatchYet = await Promise.race([
      pendingRead.then(value => ({ kind: "read" as const, value })),
      new Promise<{ kind: "timeout" }>(resolve => setTimeout(() => resolve({ kind: "timeout" }), 25))
    ]);
    expect(noPatchYet.kind).toBe("timeout");

    second.resolve("second");
    const patch = await pendingRead;
    expect(new TextDecoder().decode(patch.value)).toContain("first:second");

    const hydration = await reader.read();
    expect(hydration.done).toBe(false);
    expect(new TextDecoder().decode(hydration.value)).toContain("window.$AD=");
    expect((await reader.read()).done).toBe(true);
  });


});
