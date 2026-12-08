import { createOwner, disposeOwner, runWithOwner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { getHeadContext, getHeadWinners, type HeadEntry } from "../context/head-context";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { escapeHTML } from "./serialize";
import {
  SSR_ASYNC,
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_ERROR_BOUNDARY,
  SSR_TEXT,
  type SSR_NODE,
  resolveSSRChild
} from "./nodes";
import { initializeSSRModuleContext } from "../context/ssr-modules";
import {
  initializeSSRRequestContext,
  type SSRRequestContextOptions,
  type SSRResponseContext
} from "../context/ssr-request-context";

export type RenderToServerStreamOptions = SSRRequestContextOptions;

export type RenderToServerStreamResult = {
  body: ReadableStream<Uint8Array>;
  head: { render(): string };
  modules: Set<string>;
  response: SSRResponseContext;
};

export type ServerStreamComponent<P = void> = (props: P) => unknown;

function renderHeadEntry(entry: HeadEntry): string {
  const attributes = Object.entries(entry.attributes)
    .map(([name, value]) => name + '="' + escapeHTML(value) + '"')
    .join(" ");
  const identityAttribute = ' data-vynn-head-key="' + escapeHTML(entry.identity) + '"';
  const suffix = attributes ? " " + attributes + identityAttribute : identityAttribute;

  if (entry.tag === "title") {
    return "<title" + suffix + ">" + escapeHTML(entry.children) + "</title>";
  }

  return "<" + entry.tag + suffix + ">";
}

function renderHeadMarkup(entries: HeadEntry[]): string {
  return entries.map(renderHeadEntry).join("");
}

function renderHeadPatch(html: string, nonce?: string): string {
  const nonceAttribute = nonce ? ' nonce="' + escapeHTML(nonce) + '"' : "";
  const serialized = JSON.stringify(html).replace(/</g, "\\u003c");

  return (
    "<script" + nonceAttribute + ">(function(){" +
    "var t=document.createElement('template');t.innerHTML=" + serialized + ";" +
    "var n=t.content.children;" +
    "document.head.querySelectorAll('[data-vynn-head-key]').forEach(function(e){e.remove()});" +
    "for(var i=0;i<n.length;i++)document.head.appendChild(n[i]);" +
    "})();document.currentScript.remove();</script>"
  );
}

function renderText(node: SSR_TEXT): string {
  return node.value === "" ? "<!--$0-->" : escapeHTML(node.value);
}

function renderComment(node: SSR_COMMENT): string {
  return "<!--" + node.value.replace(/--/g, "- -").replace(/-$/g, "- ") + "-->";
}

const RCDATA_ELEMENTS = new Set(["title", "textarea"]);

function getRCDATAStreamMarker(id: number, edge: "start" | "end"): string {
  const bits = id.toString(2).replace(/0/g, "\u200B").replace(/1/g, "\u200C");
  const separator = edge === "start" ? "\u2063" : "\u2064";
  return separator + bits + separator;
}

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);

function renderElement(node: SSR_ELEMENT, children: string): string {
  const attributes = Object.entries(node.attributes)
    .map(([name, value]) => {
      if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) {
        throw new Error("[vynn/core] Invalid SSR attribute name: " + name);
      }
      return name + '="' + escapeHTML(value) + '"';
    })
    .join(" ");
  const suffix = attributes ? " " + attributes : "";

  if (VOID_ELEMENTS.has(node.type.toLowerCase())) {
    if (node.innerHTML !== undefined || node.rawTextContent !== undefined || children !== "") {
      throw new Error("[vynn/core] A void element cannot have children or raw HTML: <" + node.type + ">.");
    }
    return "<" + node.type + suffix + ">";
  }

  const content = node.innerHTML !== undefined
    ? node.innerHTML
    : node.rawTextContent !== undefined
      ? node.rawTextContent
      : children;
  const rawMarker = node.innerHTML === undefined ? "" : ' data-vynn-raw-html=""';
  return "<" + node.type + suffix + rawMarker + ">" + content + "</" + node.type + ">";
}

function requestAbortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

async function waitForPromises(
  promises: Promise<unknown>[],
  signal?: AbortSignal
): Promise<void> {
  const all = Promise.allSettled(promises);

  if (!signal) {
    await all;
    return;
  }

  if (signal.aborted) {
    void all.catch(() => undefined);
    throw requestAbortReason(signal);
  }

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(requestAbortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    all.then(
      () => {
        cleanup();
        if (signal.aborted) reject(requestAbortReason(signal));
        else resolve();
      },
      error => {
        cleanup();
        reject(error);
      }
    );
  });
}

function renderPatch(
  id: number,
  html: string,
  nonce?: string,
  rcdata = false
): string {
  const nonceAttribute = nonce ? ' nonce="' + escapeHTML(nonce) + '"' : "";
  const patch = '<template data-vynn-stream-patch="' + id + '">' + html + "</template>";

  if (rcdata) {
    const startMarker = JSON.stringify(getRCDATAStreamMarker(id, "start"));
    const endMarker = JSON.stringify(getRCDATAStreamMarker(id, "end"));
    const script =
      "<script" + nonceAttribute + ">(function(){" +
      'var t=document.querySelector(\'template[data-vynn-stream-patch="' + id + '"]\');' +
      "if(!t)return;" +
      "var s=" + startMarker + ",e=" + endMarker + ";" +
      "var w=document.createTreeWalker(document,4),n;" +
      "while(w.nextNode()){n=w.currentNode;var v=n.nodeValue||'';var a=v.indexOf(s);if(a<0)continue;" +
      "var b=v.indexOf(e,a+s.length);if(b<0)continue;" +
      "var p=n.parentNode,before=v.slice(0,a),after=v.slice(b+e.length);" +
      "var d=document.createElement('template');d.innerHTML=t.innerHTML;" +
      "var value=d.content.textContent||'';" +
      "if(before)p.insertBefore(document.createTextNode(before),n);" +
      "if(value)p.insertBefore(document.createTextNode(value),n);" +
      "if(after)p.insertBefore(document.createTextNode(after),n);" +
      "p.removeChild(n);t.remove();return;}" +
      "t.remove();})();document.currentScript.remove();</script>";

    return patch + script;
  }

  return (
    patch +
    "<script" + nonceAttribute + ">(function(){" +
    'var t=document.querySelector(\'template[data-vynn-stream-patch="' + id + '"]\');' +
    "if(!t)return;" +
    'var w=document.createTreeWalker(document,128),s=null,e=null,n;' +
    "while(w.nextNode()){n=w.currentNode;" +
    'if(n.data==="vynn:async:start:' + id + '")s=n;' +
    'else if(n.data==="vynn:async:end:' + id + '")e=n;}' +
    "if(!s||!e||!e.parentNode)return;" +
    "var p=e.parentNode,c=s.nextSibling;" +
    "while(c&&c!==e){var x=c.nextSibling;c.remove();c=x;}" +
    "p.insertBefore(t.content,e);s.remove();e.remove();t.remove();" +
    "})();document.currentScript.remove();</script>"
  );
}

/**
 * Streams initial fallback HTML immediately, then emits template/script patches
 * as async boundaries settle. Each request owns its render lifetime until the
 * stream closes, errors, is aborted, or is cancelled by its consumer.
 */
export function renderToServerStream<P>(
  component: ServerStreamComponent<P>,
  props?: P,
  options: RenderToServerStreamOptions = {}
): RenderToServerStreamResult {
  if (typeof component !== "function") {
    throw new TypeError("[vynn/core] renderToServerStream() requires a component function.");
  }

  const initialSignal = options.signal ?? options.request?.signal;
  if (initialSignal?.aborted) {
    throw requestAbortReason(initialSignal);
  }

  const owner = createOwner(null);
  const requestContext = initializeSSRRequestContext(owner, options);
  const modules = initializeSSRModuleContext(owner);
  const signal = requestContext.signal;
  const nonce = requestContext.response.nonce;
  let rootNodes: SSR_NODE[];

  try {
    rootNodes = runWithOwner(owner, () =>
      resolveSSRChild(() => untrack(() => component(props as P)))
    );
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }

  const headContext = getHeadContext(owner);
  let currentHeadMarkup = renderHeadMarkup(getHeadWinners(headContext));
  let previousHead = currentHeadMarkup;
  let cancelStream = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const readyTasks: Array<() => Promise<void>> = [];
      let pendingTasks = 0;
      let nextBoundaryId = 0;
      let initialSent = false;
      let streamClosed = false;
      let disposed = false;

      const removeAbortListener = () => {
        signal.removeEventListener("abort", onAbort);
      };

      const dispose = () => {
        if (disposed) return;
        disposed = true;
        removeAbortListener();
        try {
          disposeOwner(owner);
        } catch {
          // Preserve the stream's original close/error reason.
        }
      };

      const enqueue = (value: string) => {
        if (streamClosed || value === "") return;
        controller.enqueue(encoder.encode(value));
      };

      const enqueueHeadPatch = () => {
        const nextHead = renderHeadMarkup(getHeadWinners(headContext));
        if (nextHead === previousHead) return;
        previousHead = nextHead;
        currentHeadMarkup = nextHead;
        enqueue(renderHeadPatch(nextHead, nonce));
      };

      const closeIfReady = () => {
        if (streamClosed || !initialSent || pendingTasks > 0 || readyTasks.length > 0) return;
        streamClosed = true;
        removeAbortListener();
        try {
          controller.close();
        } finally {
          dispose();
        }
      };

      const fail = (error: unknown) => {
        if (streamClosed) return;
        streamClosed = true;
        removeAbortListener();
        try {
          controller.error(error);
        } finally {
          dispose();
        }
      };

      const renderInitialNodes = (
        nodes: SSR_NODE[],
        errorFallback?: (error: Error) => string,
        rcdata = false
      ): string => {
        const output: string[] = [];
        let previousWasText = false;

        for (const node of nodes) {
          if (streamClosed) break;

          let chunk: string;

          if (node instanceof SSR_TEXT) {
            chunk = rcdata ? escapeHTML(node.value) : renderText(node);
          } else if (node instanceof SSR_COMMENT) {
            chunk = rcdata ? "" : renderComment(node);
          } else if (node instanceof SSR_ASYNC) {
            const id = nextBoundaryId++;
            const fallback = renderInitialNodes(
              runWithOwner(owner, node.fallback),
              errorFallback,
              rcdata
            );

            pendingTasks++;
            readyTasks.push(async () => {
              await waitForPromises(node.promises, signal);
              if (streamClosed) return;

              let html: string;

              try {
                let children: SSR_NODE[];

                while (true) {
                  try {
                    children = runWithOwner(owner, node.children);
                    break;
                  } catch (error) {
                    if (!(error instanceof NotReadyError)) throw error;
                    await waitForPromises([error.promise], signal);
                    if (streamClosed) return;
                  }
                }

                html = renderInitialNodes(children, errorFallback, rcdata);
              } catch (error) {
                // Aborting a request must terminate the stream, not render a
                // user fallback. Other descendant render errors belong to
                // the nearest enclosing Catch boundary.
                if (signal.aborted || !(error instanceof Error) || !errorFallback) {
                  throw error;
                }

                html = errorFallback(error);
              }

              if (!streamClosed) {
                enqueue(renderPatch(id, html, nonce, rcdata));
                enqueueHeadPatch();
              }
            });

            chunk = rcdata
              ? getRCDATAStreamMarker(id, "start") + fallback + getRCDATAStreamMarker(id, "end")
              : "<!--vynn:async:start:" + id + "-->" + fallback + "<!--vynn:async:end:" + id + "-->";
          } else if (node instanceof SSR_ERROR_BOUNDARY) {
            const renderFallback = (error: Error) => {
              try {
                return renderInitialNodes(
                  runWithOwner(owner, () => node.fallback(error)),
                  errorFallback,
                  rcdata
                );
              } catch (fallbackError) {
                if (!(fallbackError instanceof Error) || !errorFallback) throw fallbackError;
                return errorFallback(fallbackError);
              }
            };

            try {
              chunk = renderInitialNodes(
                runWithOwner(owner, node.children),
                renderFallback,
                rcdata
              );
            } catch (error) {
              if (!(error instanceof Error)) throw error;
              chunk = renderFallback(error);
            }
          } else if (node instanceof SSR_ELEMENT) {
            if (rcdata) {
              if (node.innerHTML !== undefined) chunk = escapeHTML(node.innerHTML);
              else if (node.rawTextContent !== undefined) chunk = escapeHTML(node.rawTextContent);
              else chunk = renderInitialNodes(node.children, errorFallback, true);
            } else {
              chunk = renderElement(
                node,
                renderInitialNodes(
                  node.children,
                  errorFallback,
                  RCDATA_ELEMENTS.has(node.type.toLowerCase())
                )
              );
            }
          } else {
            throw new TypeError("[vynn/core] Unknown SSR node in stream.");
          }

          const currentIsText = node instanceof SSR_TEXT;
          if (!rcdata && previousWasText && currentIsText) output.push("<!--/-->");
          output.push(chunk);
          previousWasText = currentIsText;
        }

        return output.join("");
      };

      const drainTasks = () => {
        while (!streamClosed && readyTasks.length > 0) {
          const task = readyTasks.shift()!;
          void task().then(
            () => {
              pendingTasks--;
              drainTasks();
              closeIfReady();
            },
            error => fail(error)
          );
        }
      };

      const onAbort = () => fail(requestAbortReason(signal));

      cancelStream = () => {
        if (streamClosed) return;
        streamClosed = true;
        removeAbortListener();
        dispose();
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        const initialHTML = renderInitialNodes(rootNodes);
        enqueue(initialHTML);
        initialSent = true;
        drainTasks();
        closeIfReady();
      } catch (error) {
        fail(error);
      }
    },

    cancel() {
      cancelStream();
    }
  });

  return {
    body,
    head: { render: () => currentHeadMarkup },
    modules,
    response: requestContext.response
  };
}
