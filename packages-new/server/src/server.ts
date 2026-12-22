import {
  ASYNC_DATA_SSR_KEY,
  createOwner,
  disposeOwner,
  getAsyncResourceValues,
  initializeAsyncHydrationRuntime,
  runWithOwner,
  type Owner
} from "@vynn-new/reactivity";
import {
  deserializeAsyncHydrationValue,
  serializeAsyncHydrationValue
} from "@vynn-new/server-functions/serialization";
import {
  createAsyncBoundaryScheduler,
  renderToAsyncString,
  renderValueToAsyncChunks,
  withAsyncBoundaryScheduler,
  SSR_FLUSH,
  SSR_ROUTER_PREFLIGHT,
  type AsyncBoundaryScheduler,
  type AsyncChunkRunner,
  type AsyncSSRChunkSource,
  type SSRStreamChunk
} from "./ssr/async.js";
import { renderToStream } from "./ssr/stream.js";
import { initializeSsrModuleContext } from "./ssr/modules.js";
import {
  getSSRPreflight,
  getSSRResponseMetadata,
  initializeSSRRequestContext
} from "@vynn-new/reactivity";
import { serializeAttributeValue } from "./ssr/serialize.js";
import { hasSSRPortals } from "./ssr/portal-target.js";
import { PORTAL_COMPLETE_MARKER, PORTAL_BOOTSTRAP_MARKER, renderPortalBootstrap } from "./ssr/portal-bootstrap.js";
import {
  getCurrentRequestContext,
  runWithRequestContext,
  type RequestContext
} from "./request/context.js";

export interface SsrRenderResult<TBody> {
  readonly body: TBody;
  readonly modules: ReadonlySet<string>;
  readonly response?: RequestContext["response"];
  readonly ready?: Promise<void>;
}

function serializeInlineScriptValue(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function renderAsyncResourceData(owner: Owner, nonce?: string): string {
  const values = getAsyncResourceValues(owner);
  if (!values || Object.keys(values).length === 0) return "";

  const serialized = Object.fromEntries(
    Object.entries(values).map(([id, value]) => [
      id,
      serializeAsyncHydrationValue(value)
    ])
  );

  return "<script" + serializeAttributeValue("nonce", nonce) + ">" +
    "window." + ASYNC_DATA_SSR_KEY + "=" + serializeInlineScriptValue(serialized) +
    ";document.currentScript.remove();</script>";
}

interface PrimedSSRSource {
  readonly source: AsyncIterable<SSRStreamChunk>;
  readonly ready: Promise<void>;
}

/**
 * Pulls only the first shell chunk before resolving response preflight.
 *
 * The server Router registers its preflight synchronously when it is
 * constructed, before yielding SSR_ROUTER_PREFLIGHT. When Router is the root
 * render result (the normal app shape), this first pull discovers the
 * preflight before HTTP headers are committed.
 *
 * Non-router SSR streams must remain lazy: they may be infinite or wait for
 * external input, so priming must never drain them merely to prove that no
 * Router marker will appear. Their first chunk is replayed and the rest of
 * the iterator streams normally.
 */
function isStructuralPrelude(chunk: SSRStreamChunk): boolean {
  return typeof chunk === "string" &&
    /^<!--\/?vynn:[^>]*-->$/.test(chunk);
}

function primeSSRSource(
  value: AsyncSSRChunkSource,
  run: AsyncChunkRunner,
  createReady: () => Promise<void>
): PrimedSSRSource {
  const iterator = renderValueToAsyncChunks(value, run)[Symbol.asyncIterator]();
  const priming = (async () => {
    const buffered: SSRStreamChunk[] = [];
    let routerPreflight = false;
    let done = false;

    // The compiled root component may emit one or more structural range
    // comments before it invokes its Router child. Scan only that comment
    // prefix: once actual HTML/text is reached, release the stream immediately
    // rather than buffering a non-router async iterator to completion.
    while (true) {
      const next = await iterator.next();
      if (next.done) {
        done = true;
        break;
      }
      if (next.value === SSR_ROUTER_PREFLIGHT) {
        routerPreflight = true;
        break;
      }
      buffered.push(next.value);
      if (!isStructuralPrelude(next.value)) break;
    }

    return { buffered, routerPreflight, done };
  })();

  const source = (async function* (): AsyncGenerator<SSRStreamChunk> {
    const initial = await priming;
    try {
      yield* initial.buffered;
      if (initial.done) return;

      while (true) {
        const next = await iterator.next();
        if (next.done) return;
        if (next.value === SSR_ROUTER_PREFLIGHT) continue;
        yield next.value;
      }
    } finally {
      // The output stream may be cancelled while this wrapper is suspended at
      // a yielded chunk. Forward cancellation to the original renderer so its
      // generator finalizers and Owner cleanup still run.
      if (!initial.done) await iterator.return?.(undefined);
    }
  })();

  return {
    source,
    ready: priming.then(() => createReady())
  };
}

function renderAsyncPatchBootstrap(nonce?: string): string {
  const source = `(() => {
    const script = document.currentScript;
    const root = script && script.parentNode;
    if (!root || typeof MutationObserver === "undefined") return;
    script.remove();

    const patchSelector = "template[data-vynn-async-patch]";
    const completionSelector = "template[data-vynn-async-complete]";

    function findStart(container, id) {
      const document = container.ownerDocument || globalThis.document;
      const walker = document.createTreeWalker(container, 128);
      let node;
      while ((node = walker.nextNode())) {
        if (node.data === "vynn:" + id) return node;
      }

      for (const template of container.querySelectorAll("template")) {
        const found = findStart(template.content, id);
        if (found) return found;
      }
      return null;
    }

    function findEnd(start) {
      const id = start.data.slice("vynn:".length);
      let depth = 1;
      let node = start.nextSibling;
      while (node) {
        if (node.nodeType === 8) {
          if (node.data === "vynn:" + id) depth++;
          else if (node.data === "/vynn:" + id && --depth === 0) return node;
        }
        node = node.nextSibling;
      }
      return null;
    }

    function collectPatches(container, output) {
      for (const template of container.querySelectorAll("template")) {
        if (template.matches(patchSelector)) output.push(template);
        collectPatches(template.content, output);
      }
      return output;
    }

    function applyPatches() {
      let progressed;
      do {
        progressed = false;
        for (const patch of collectPatches(root, [])) {
          const id = patch.getAttribute("data-vynn-async-patch");
          if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) continue;

          const start = findStart(root, id);
          if (!start || !start.parentNode) continue;
          const end = findEnd(start);
          if (!end || end.parentNode !== start.parentNode) continue;

          if (
            patch.hasAttribute("data-vynn-async-kind") ||
            (patch.hasAttribute("data-vynn-async-render-prop") &&
              !patch.hasAttribute("data-vynn-async-value"))
          ) continue;

          const parent = start.parentNode;
          let node = start.nextSibling;
          while (node && node !== end) {
            const next = node.nextSibling;
            parent.removeChild(node);
            node = next;
          }

          const document = root.ownerDocument || globalThis.document;
          const metadata = document.createElement("template");
          metadata.setAttribute("data-vynn-async-result", id);
          const encoded = patch.getAttribute("data-vynn-async-value");
          if (encoded !== null) {
            metadata.setAttribute("data-vynn-async-value", encoded);
          }

          start.data = "vynn:" + id + ":ready";
          end.data = "/vynn:" + id + ":ready";
          parent.insertBefore(metadata, end);
          parent.insertBefore(patch.content, end);
          patch.remove();
          progressed = true;
        }
      } while (progressed);
    }

    let observer;
    function observeReachableTemplateContents() {
      observer.disconnect();
      const observed = new Set();
      function observe(container) {
        if (observed.has(container)) return;
        observed.add(container);
        observer.observe(container, { childList: true, subtree: true });
        for (const template of container.querySelectorAll("template")) {
          observe(template.content);
        }
      }
      observe(root);
    }

    function onMutation() {
      applyPatches();
      const complete = root.querySelector(completionSelector);
      if (complete) {
        complete.remove();
        observer.disconnect();
      } else {
        observeReachableTemplateContents();
      }
    }

    observer = new MutationObserver(onMutation);
    observeReachableTemplateContents();
    applyPatches();
    const complete = root.querySelector(completionSelector);
    if (complete) {
      complete.remove();
      observer.disconnect();
    }
  })();`;
  return "<script data-vynn-async-bootstrap" +
    serializeAttributeValue("nonce", nonce) + ">" + source + "</script>";
}

async function* renderRoot(
  value: AsyncIterable<SSRStreamChunk>,
  run: AsyncChunkRunner,
  scheduler: AsyncBoundaryScheduler,
  owner: Owner,
  nonce?: string,
  progressivePatches = false,
  ready?: Promise<void>
): AsyncGenerator<SSRStreamChunk> {
  if (ready) await ready;
  if (progressivePatches) yield renderAsyncPatchBootstrap(nonce);
  yield "<!--vynn-root-->";
  yield* value;
  yield "<!--/vynn-root-->";
  // Flush the complete shell before waiting for any async boundary patches.
  yield SSR_FLUSH;
  yield* scheduler.drain();
  if (run(() => hasSSRPortals())) yield PORTAL_COMPLETE_MARKER;

  // The client entry is appended after this stream by the Vite plugin, so the
  // completed resource snapshot is available before hydrate() creates state.
  const hydrationData = renderAsyncResourceData(owner, nonce);
  if (hydrationData) yield hydrationData;
  if (progressivePatches) yield "<template data-vynn-async-complete></template>";
}

export function renderToServer(
  App: () => AsyncSSRChunkSource,
  mode: "string",
  request?: Request | RequestContext
): Promise<SsrRenderResult<string>>;
export function renderToServer(
  App: () => AsyncSSRChunkSource,
  mode: "stream",
  request?: Request | RequestContext
): SsrRenderResult<ReadableStream<Uint8Array>>;
export function renderToServer(
  App: () => AsyncSSRChunkSource,
  mode: "string" | "stream",
  request?: Request | RequestContext
): Promise<SsrRenderResult<string>> | SsrRenderResult<ReadableStream<Uint8Array>>;
export function renderToServer(
  App: () => AsyncSSRChunkSource,
  mode: "string" | "stream",
  request?: Request | RequestContext
): Promise<SsrRenderResult<string>> | SsrRenderResult<ReadableStream<Uint8Array>> {
  const render = (context?: RequestContext) => {
    const owner = createOwner(null);
    const modules = new Set<string>();
    runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue);
      initializeSsrModuleContext(modules);
      initializeSSRRequestContext(owner, context?.signal);
    });
    const result = <TBody>(body: TBody, ready?: Promise<void>): SsrRenderResult<TBody> => ({
      body,
      modules,
      ...(context ? { response: context.response } : {}),
      ...(ready ? { ready } : {})
    });
    const execute = <T>(operation: () => T): T =>
      context ? runWithRequestContext(context, operation) : operation();

    let scheduler: AsyncBoundaryScheduler;
    const run: AsyncChunkRunner = operation =>
      execute(() => withAsyncBoundaryScheduler(
        scheduler,
        () => runWithOwner(owner, operation)
      ));
    scheduler = createAsyncBoundaryScheduler(run);

    const createReady = () => getSSRPreflight(owner).then(() => {
      const metadata = getSSRResponseMetadata(owner);
      if (context) {
        if (metadata.status !== undefined) context.response.status = metadata.status;
        for (const [name, value] of metadata.headers) {
          context.response.headers.set(name, value);
        }
      }
    });

    if (mode === "string") {
      return Promise.resolve()
        .then(() => execute(() => withAsyncBoundaryScheduler(
          scheduler,
          () => runWithOwner(owner, App)
        )))
        .then(async value => {
          const primed = primeSSRSource(value, run, createReady);
          await primed.ready;
          return renderToAsyncString(
            renderRoot(primed.source, run, scheduler, owner, context?.response.nonce, false, primed.ready),
            run
          );
        })
        .then(html => result(html.replace(PORTAL_BOOTSTRAP_MARKER, renderPortalBootstrap(context?.response.nonce))))
        .finally(() => {
          scheduler.cancel();
          disposeOwner(owner);
        });
    }

    try {
      const value = execute(() => withAsyncBoundaryScheduler(
        scheduler,
        () => runWithOwner(owner, App)
      ));
      const primed = primeSSRSource(value, run, createReady);
      const body = renderToStream(renderRoot(primed.source, run, scheduler, owner, context?.response.nonce, true, primed.ready), {
        run,
        portalBootstrap: renderPortalBootstrap(context?.response.nonce),
        onCancel: () => scheduler.cancel(),
        onComplete: () => {
          scheduler.cancel();
          disposeOwner(owner);
        }
      });
      return result(body, primed.ready);
    } catch (error) {
      disposeOwner(owner);
      throw error;
    }
  };

  const activeRequest = request ?? getCurrentRequestContext();
  return activeRequest
    ? runWithRequestContext(activeRequest, render)
    : render();
}
