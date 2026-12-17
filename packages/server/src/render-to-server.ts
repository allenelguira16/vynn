import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { serializeResourceSnapshotValue } from "@vynn/reactivity/internal";
import { $cmpnt, type RenderNode, type Renderable } from "@vynn/render";
import { withRenderHost, withRenderAttempt } from "@vynn/render/internal";
import { setServerResponseStatusWriter } from "./server-response";
import {
  createServerRequestContext,
  setServerRequestContext,
  type RequestContext,
} from "./request-context";
import { HTML_NAMESPACE } from "./namespace";
import {
  createServerRenderHost,
  isServerAsyncBoundaryNode,
  isServerCommentNode,
  isServerElementNode,
  isServerFragmentNode,
  isServerPendingNode,
  isServerRCDATAElement,
  isServerTextNode,
  type ServerAsyncBoundaryNodeValue,
  type ServerPendingNodeValue,
} from "./server-host";

export type ServerRenderOptions = {
  request?: Request;
  signal?: AbortSignal;
  nonce?: string;
  status?: number;
  headers?: HeadersInit;
  locals?: Map<unknown, unknown>;
  requestContext?: RequestContext;
};

export interface ServerResponseState {
  status: number;
  headers: Headers;
  nonce?: string;
}

export interface SsrRenderResult<TBody> {
  readonly body: TBody;
  readonly modules: ReadonlySet<string>;
  readonly response: ServerResponseState;
}

const FALLBACK_START = "f";
const FALLBACK_END = "/f";
const APPLY_PATCH = "$AP";
const ASYNC_DATA = "$AD";

function getSignal(input?: Request | ServerRenderOptions): AbortSignal | undefined {
  if (isRequest(input)) return input.signal;
  return input?.signal ?? input?.requestContext?.signal ?? input?.request?.signal;
}

function getRequest(input?: Request | ServerRenderOptions): Request | undefined {
  if (isRequest(input)) return input;
  return input?.requestContext?.request ?? input?.request;
}

function isRequest(input?: Request | ServerRenderOptions): input is Request {
  return !!input &&
    typeof (input as Request).url === "string" &&
    typeof (input as Request).headers?.get === "function";
}

function createServerResponse(input?: Request | ServerRenderOptions): ServerResponseState {
  const options = input && !isRequest(input) ? input : undefined;
  if (options?.requestContext) return options.requestContext.response;
  const status = options?.status ?? 200;
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RangeError("[Vynn] Server response status must be an integer between 200 and 599.");
  }

  return {
    status,
    headers: new Headers(options?.headers),
    ...(options?.nonce === undefined ? {} : { nonce: options.nonce }),
  };
}

function installServerResponse(
  owner: ReturnType<typeof createOwner>,
  response: ServerResponseState,
  input?: Request | ServerRenderOptions,
  signal?: AbortSignal,
): void {
  runWithOwner(owner, () => {
    setServerResponseStatusWriter(status => {
      response.status = status;
    });
    const request = getRequest(input);
    if (request) {
      const options = input && !isRequest(input) ? input : undefined;
      const context = options?.requestContext ?? createServerRequestContext(
        request, response, signal ?? request.signal, options?.locals,
      );
      if (context.request !== request) {
        throw new TypeError("[Vynn] The supplied request context belongs to a different Request.");
      }
      setServerRequestContext(context);
    }
  });
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The SSR request was aborted.");
  error.name = "AbortError";
  return error;
}

function waitForRequest<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }

  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(abortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => {
        cleanup();
        if (signal.aborted) reject(abortReason(signal));
        else resolve(value);
      },
      cause => {
        cleanup();
        reject(cause);
      },
    );
  });
}

function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, character => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return character;
    }
  });
}

function assertSafeAttributeName(name: string): void {
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) {
    throw new TypeError("[Vynn] Invalid HTML/SVG attribute name: " + JSON.stringify(name));
  }
  if (/^on[a-z]/i.test(name)) {
    throw new TypeError("[Vynn] Inline event-handler attributes are not supported.");
  }
}

const urlAttributes = new Set([
  "action", "archive", "background", "cite", "classid", "codebase", "data",
  "formaction", "href", "longdesc", "manifest", "profile", "poster", "src",
  "usemap", "xlink:href", "xlinkhref", "xml:base", "xmlbase",
]);

function assertSafeURLAttribute(name: string, value: string, elementName: string): void {
  const attribute = name.toLowerCase();
  if (!urlAttributes.has(attribute) && attribute !== "srcset") return;

  const compact = Array.from(value)
    .filter(character => {
      const code = character.charCodeAt(0);
      return code > 0x20 && code !== 0x7f;
    })
    .join("");
  if (attribute === "srcset") {
    if (/(?:^|,)(?:javascript|vbscript|file|data):/i.test(compact)) {
      throw new TypeError("[Vynn] Unsafe URL scheme in srcset attribute.");
    }
    return;
  }

  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(compact)?.[1]?.toLowerCase();
  if (!scheme || scheme === "http" || scheme === "https") return;
  if (
    (attribute === "href" || attribute === "xlink:href" || attribute === "xlinkhref") &&
    (scheme === "mailto" || scheme === "tel")
  ) return;
  if (
    scheme === "data" &&
    ["img", "source", "video"].includes(elementName.toLowerCase()) &&
    ["src", "poster"].includes(attribute) &&
    /^data:image\/(?:png|gif|jpe?g|webp|avif|bmp|x-icon);/i.test(compact)
  ) return;
  if (
    scheme === "blob" &&
    (
      (attribute === "src" && ["img", "source", "audio", "video"].includes(elementName.toLowerCase())) ||
      (attribute === "poster" && elementName.toLowerCase() === "video")
    )
  ) return;

  throw new TypeError(
    "[Vynn] Unsafe URL scheme " + JSON.stringify(scheme) + " in " + attribute + ".",
  );
}

function hasNoHTMLTags(value: string): boolean {
  return !/<[^>]+>/.test(value);
}

function joinHTML(chunks: string[]): string {
  const result: string[] = [];
  for (let index = 0; index < chunks.length; index++) {
    const current = chunks[index]!;
    const next = chunks[index + 1];
    result.push(current);
    if (current && next && hasNoHTMLTags(current) && hasNoHTMLTags(next)) {
      result.push("<!--/-->");
    }
  }
  return result.join("");
}

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

type PendingNode = ServerPendingNodeValue | ServerAsyncBoundaryNodeValue;
type PendingRenderer = (node: PendingNode) => string | Promise<string>;

async function renderNode(
  node: RenderNode,
  signal?: AbortSignal,
  onPending?: PendingRenderer,
  rcdataContext = false,
): Promise<string> {
  if (isServerPendingNode(node)) {
    if (onPending && !rcdataContext) return await onPending(node);
    await waitForRequest(node.promise, signal);
    if (signal?.aborted) throw abortReason(signal);
    return renderNodes(node.retry(), signal, undefined, rcdataContext);
  }

  if (isServerAsyncBoundaryNode(node)) {
    if (onPending && !rcdataContext) return await onPending(node);
    await waitForRequest(Promise.allSettled(node.promises), signal);
    if (signal?.aborted) throw abortReason(signal);

    try {
      return await renderNodes(node.children(), signal, undefined, rcdataContext);
    } catch (cause) {
      const fallback = node.renderErrorFallback?.(cause);
      if (fallback === undefined) throw cause;
      return renderNodes(fallback, signal, undefined, rcdataContext);
    }
  }

  if (isServerTextNode(node)) {
    return node.value === "" ? "<!--$0-->" : escapeHtml(node.value);
  }

  if (isServerCommentNode(node)) {
    const comment = "<!--" + node.value + "-->";
    return rcdataContext ? escapeHtml(comment) : comment;
  }
  if (isServerFragmentNode(node)) {
    return renderNodes(node.children, signal, onPending, rcdataContext);
  }

  if (isServerElementNode(node)) {
    const attributes = Array.from(node.attributes, ([name, value]) => {
      assertSafeAttributeName(name);
      assertSafeURLAttribute(name, value, node.type);
      return name + '="' + escapeHtml(value) + '"';
    });
    const attrText = attributes.length ? " " + attributes.join(" ") : "";
    const hasRawHTML = node.innerHTML !== undefined;

    if (voidElements.has(node.type.toLowerCase())) {
      if (node.children.length > 0 || hasRawHTML) {
        console.warn(
          "[vynn]: <" + node.type +
          "> is a void element and cannot have children or raw HTML; its content will be ignored.",
        );
      }
      return "<" + node.type + attrText + ">";
    }

    const marker = hasRawHTML ? ' data-vynn-raw-html=""' : "";
    const isRCDATA = isServerRCDATAElement(node);
    const children = hasRawHTML
      ? node.innerHTML!
      : await renderNodes(
        node.children,
        signal,
        isRCDATA ? undefined : onPending,
        isRCDATA,
      );
    return "<" + node.type + attrText + marker + ">" + children + "</" + node.type + ">";
  }

  throw new TypeError("[vynn/server]: Unsupported node encountered during serialization.");
}

async function renderNodes(
  nodes: readonly RenderNode[],
  signal?: AbortSignal,
  onPending?: PendingRenderer,
  rcdataContext = false,
): Promise<string> {
  const chunks: string[] = [];
  for (const node of nodes) {
    chunks.push(await renderNode(node, signal, onPending, rcdataContext));
  }
  return rcdataContext ? chunks.join("") : joinHTML(chunks);
}

function renderNonceAttribute(nonce?: string): string {
  return nonce ? ' nonce="' + escapeHtml(nonce) + '"' : "";
}

function renderPatch(id: number, html: string, nonce?: string): string {
  return '<template data-patch="' + id + '">' + html + "</template>" +
    "<script" + renderNonceAttribute(nonce) + ">" + APPLY_PATCH + "(" + id +
    ");document.currentScript.remove();</script>";
}

function renderPatchRuntime(nonce?: string): string {
  return "<script" + renderNonceAttribute(nonce) + ">" +
    "var q=[];function f(){for(var p=1;p;){p=0;for(var i=q.length-1;i>=0;i--)if(q[i]()){q.splice(i,1);p=1}}}" +
    "function u(p){q.push(p);f()}" +
    "function r(s,e){var w=document.createTreeWalker(document,NodeFilter.SHOW_COMMENT),a=null,b=null;while(w.nextNode()){var n=w.currentNode;if(n.data===s)a=n;if(n.data===e)b=n}return[a,b]}" +
    "function patch(t,s,e){u(function(){var x=document.querySelector('template[data-patch=\"'+t+'\"]');if(!x)return false;var a=r(s,e),b=a[0],c=a[1];if(!b||!c||!c.parentNode)return false;var p=c.parentNode,n=b.nextSibling;while(n&&n!==c){var z=n.nextSibling;n.remove();n=z}p.insertBefore(x.content,c);x.remove();b.remove();c.remove();return true})}" +
    "window." + APPLY_PATCH + "=function(i){patch(i,'" + FALLBACK_START + ":'+i,'" + FALLBACK_END + ":'+i)};" +
    "document.currentScript.remove();</script>";
}

function renderResourceSnapshot(
  values: Readonly<Record<string, unknown>>,
  nonce?: string,
): string {
  const encoded: Record<string, unknown> = Object.create(null);
  for (const [id, value] of Object.entries(values)) {
    const result = serializeResourceSnapshotValue(value);
    if (result.ok) encoded[id] = result.value;
  }

  if (Object.keys(encoded).length === 0) return "";
  const json = (JSON.stringify(encoded) ?? "{}")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return "<script" + renderNonceAttribute(nonce) + ">window." + ASYNC_DATA +
    "=" + json + ";document.currentScript.remove();</script>";
}

async function renderToServerString(
  App: () => Renderable,
  signal: AbortSignal | undefined,
  response: ServerResponseState,
  input?: Request | ServerRenderOptions,
): Promise<SsrRenderResult<string>> {
  if (signal?.aborted) throw abortReason(signal);

  const owner = createOwner(null);
  installServerResponse(owner, response, input, signal);
  const session = createServerRenderHost();
  const modules = session.modules;

  try {
    const nodes = withRenderHost(owner, session.host, () =>
      withRenderAttempt(owner, () =>
        session.host.namespace.with(HTML_NAMESPACE, () =>
          session.host.resolveChildren(() => $cmpnt(App)({})),
        ),
      ),
    );

    const body = await renderNodes(nodes, signal);
    const resourceSnapshot = renderResourceSnapshot(session.getResourceValues(), response.nonce);
    return { body: body + resourceSnapshot, modules, response };
  } finally {
    disposeOwner(owner);
  }
}

function renderToServerStream(
  App: () => Renderable,
  signal: AbortSignal | undefined,
  response: ServerResponseState,
  input?: Request | ServerRenderOptions,
): SsrRenderResult<ReadableStream<Uint8Array>> {
  const owner = createOwner(null);
  installServerResponse(owner, response, input, signal);
  const session = createServerRenderHost();
  const modules = session.modules;
  const encoder = new TextEncoder();

  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let streamClosed = false;
  let initialChunkSent = false;
  let initialRenderFinished = false;
  let nextBoundaryId = 0;
  let pendingTasks = 0;
  let disposed = false;
  let removeAbortListener = () => {};
  const queuedPatches: string[] = [];

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    removeAbortListener();
    removeAbortListener = () => {};
    disposeOwner(owner);
  };

  const enqueue = (html: string): void => {
    if (streamClosed || !html || !controller) return;
    controller.enqueue(encoder.encode(html));
  };

  const enqueuePatch = (html: string): void => {
    if (streamClosed) return;
    if (initialChunkSent) enqueue(html);
    else queuedPatches.push(html);
  };

  const finishIfIdle = (): void => {
    if (streamClosed || !initialRenderFinished || pendingTasks !== 0 || !controller) return;
    try {
      enqueue(renderResourceSnapshot(session.getResourceValues(), response.nonce));
      streamClosed = true;
      controller.close();
    } catch (cause) {
      fail(cause);
      return;
    } finally {
      dispose();
    }
  };

  const fail = (cause: unknown): void => {
    if (streamClosed) return;
    streamClosed = true;
    try {
      controller?.error(cause);
    } finally {
      dispose();
    }
  };

  const renderPending: PendingRenderer = async node => {
    const id = nextBoundaryId++;
    pendingTasks++;

    const asyncBoundary = isServerAsyncBoundaryNode(node);
    const fallback = asyncBoundary
      ? await renderNodes(node.fallback, signal, renderPending)
      : "";

    void (async () => {
      try {
        const promises = asyncBoundary ? node.promises : [node.promise];
        await waitForRequest(Promise.allSettled(promises), signal);
        if (streamClosed) return;

        const children = asyncBoundary ? node.children() : node.retry();
        const html = await renderNodes(children, signal, renderPending);
        if (!streamClosed) enqueuePatch(renderPatch(id, html, response.nonce));
      } catch (cause) {
        if (!streamClosed) {
          const errorFallback = asyncBoundary
            ? node.renderErrorFallback?.(cause)
            : undefined;

          if (errorFallback !== undefined) {
            try {
              const html = await renderNodes(errorFallback, signal, renderPending);
              if (!streamClosed) enqueuePatch(renderPatch(id, html, response.nonce));
            } catch (fallbackError) {
              if (!streamClosed) fail(fallbackError);
            }
          } else {
            fail(cause);
          }
        }
      } finally {
        pendingTasks--;
        finishIfIdle();
      }
    })();

    return "<!--" + FALLBACK_START + ":" + id + "-->" +
      fallback +
      "<!--" + FALLBACK_END + ":" + id + "-->";
  };

  const start = async (): Promise<void> => {
    try {
      if (signal?.aborted) throw abortReason(signal);

      const nodes = withRenderHost(owner, session.host, () =>
        withRenderAttempt(owner, () =>
          session.host.namespace.with(HTML_NAMESPACE, () =>
            session.host.resolveChildren(() => $cmpnt(App)({})),
          ),
        ),
      );

      const html = await renderNodes(nodes, signal, renderPending);
      if (streamClosed) return;

      enqueue((nextBoundaryId > 0 ? renderPatchRuntime(response.nonce) : "") + html);
      initialChunkSent = true;
      for (const patch of queuedPatches.splice(0)) enqueue(patch);
    } catch (cause) {
      fail(cause);
    } finally {
      initialRenderFinished = true;
      finishIfIdle();
    }
  };

  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;

      if (signal) {
        if (signal.aborted) {
          fail(abortReason(signal));
          return;
        }
        const onAbort = () => fail(abortReason(signal));
        signal.addEventListener("abort", onAbort, { once: true });
        removeAbortListener = () => signal.removeEventListener("abort", onAbort);
      }

      void start();
    },
    cancel() {
      streamClosed = true;
      dispose();
    },
  });

  return { body, modules, response };
}

/** Render an application to a complete HTML string or a progressive HTML stream. */
export function renderToServer(
  App: () => Renderable,
  mode: "string",
  request?: Request | ServerRenderOptions,
): Promise<SsrRenderResult<string>>;
export function renderToServer(
  App: () => Renderable,
  mode: "stream",
  request?: Request | ServerRenderOptions,
): SsrRenderResult<ReadableStream<Uint8Array>>;
export function renderToServer(
  App: () => Renderable,
  mode: "string" | "stream",
  request?: Request | ServerRenderOptions,
): Promise<SsrRenderResult<string>> | SsrRenderResult<ReadableStream<Uint8Array>> {
  const signal = getSignal(request);
  const response = createServerResponse(request);
  if (mode === "stream") {
    return renderToServerStream(App, signal, response, request);
  }
  return renderToServerString(App, signal, response, request);
}
