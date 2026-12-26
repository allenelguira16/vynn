import type { JSX } from "@vynn/render";

import {
  APPLY_PATCH_SSR_KEY,
  FALLBACK_END_SSR_MARKER,
  FALLBACK_START_SSR_MARKER,
  ERROR_BOUNDARY_START_SSR_MARKER,
  ERROR_BOUNDARY_END_SSR_MARKER,
  APPLY_ERROR_BOUNDARY_PATCH_SSR_KEY,
} from "@vynn/render";
import { getOwner, runWithOwner } from "@vynn/reactivity";
import {
  SSR_ASYNC,
  SSR_COMMENT,
  SSR_DEFERRED,
  SSR_ELEMENT,
  SSR_ERROR_BOUNDARY,
  type SSR_NODE,
  SSR_TEXT,
  $mount,
  resolveNode,
} from "@vynn/render";
import { renderNonceAttribute } from "./render-script";
import {
  flattenSSRNodes,
  joinHTMLElements,
  renderAsyncUtilities,
  renderComment,
  renderElement,
  renderErrorBoundaryAsync,
  renderText,
  waitForRequest,
} from "./render-to-server.util";

export function resolveStream(
  App: () => JSX.Element,
  disposeRenderOwner: () => void,
  getNonce: () => string | undefined = () => undefined,
  requestSignal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const owner = getOwner();

  if (!owner) {
    throw new Error("[vynn]: Streaming SSR requires an active render owner.");
  }

  const encoder = new TextEncoder();

  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let pendingTasks = 0;
  let nextBoundaryId = 0;
  let initialChunkSent = false;
  let streamClosed = false;
  let renderOwnerReleased = false;
  let removeRequestAbortListener = () => {};

  const queuedPatches: string[] = [];

  function releaseRenderOwner(): void {
    if (renderOwnerReleased) return;

    renderOwnerReleased = true;
    removeRequestAbortListener();
    removeRequestAbortListener = () => {};
    disposeRenderOwner();
  }

  function enqueueChunk(html: string): void {
    if (streamClosed) return;

    controller.enqueue(encoder.encode(html));
  }

  function enqueuePatch(html: string): void {
    if (streamClosed) return;

    if (initialChunkSent) {
      enqueueChunk(html);
      return;
    }

    queuedPatches.push(html);
  }

  function flushQueuedPatches(): void {
    initialChunkSent = true;

    for (const patch of queuedPatches.splice(0)) {
      enqueueChunk(patch);
    }
  }

  function failStream(error: unknown): void {
    if (streamClosed) return;

    streamClosed = true;

    try {
      controller.error(error);
    } finally {
      releaseRenderOwner();
    }
  }

  async function finishTask(): Promise<void> {
    if (streamClosed) return;

    pendingTasks--;

    if (pendingTasks !== 0 || !initialChunkSent) return;

    try {
      enqueueChunk(runWithOwner(owner, () => renderAsyncUtilities(getNonce())));
      controller.close();
    } catch (error) {
      controller.error(error);
    } finally {
      streamClosed = true;
      releaseRenderOwner();
    }
  }

  async function renderAsyncNode(node: SSR_ASYNC, parentTag?: string): Promise<string> {
    const id = nextBoundaryId++;
    const fallbackNodes = runWithOwner(owner, node.fallback);
    const fallbackHTML = await resolve(fallbackNodes, parentTag);

    if (streamClosed) return "";

    // Keep the fallback in the initial HTML while the real children resolve.
    pendingTasks++;
    void renderAsyncChildren(node, id, parentTag);

    return (
      `<!--${FALLBACK_START_SSR_MARKER}:${id}-->` +
      fallbackHTML +
      `<!--${FALLBACK_END_SSR_MARKER}:${id}-->`
    );
  }

  async function renderAsyncChildren(
    node: SSR_ASYNC,
    boundaryId: number,
    parentTag?: string,
  ): Promise<void> {
    try {
      // Rejections become render errors only when the retry still reads the
      // failed resource. The resource stores its rejection before this retry.
      await waitForRequest(Promise.allSettled(node.promises), requestSignal);

      // A different async boundary may have already failed the stream and
      // disposed the render owner while this boundary was waiting.
      if (streamClosed) return;

      const html = await runWithOwner(owner, () => resolve(node.children(), parentTag));
      enqueuePatch(renderPatch(boundaryId, html, getNonce()));
    } catch (error) {
      if (streamClosed) return;

      try {
        const boundary = error instanceof Error
          ? runWithOwner(owner, () => node.errorBoundary?.(error))
          : undefined;

        if (!(boundary instanceof SSR_ERROR_BOUNDARY)) {
          failStream(error);
          return;
        }

        const fallbackHTML = await runWithOwner(owner, () => resolve(boundary.fallback(), parentTag));
        enqueuePatch(renderErrorBoundaryPatch(boundary.id, fallbackHTML, getNonce()));
      } catch (boundaryError) {
        failStream(boundaryError);
      }
    } finally {
      await finishTask();
    }
  }

  async function renderDeferredNode(node: SSR_DEFERRED, parentTag?: string): Promise<string> {
    // Preserve control-flow failures such as redirects for blocking work.
    // Otherwise retry after settlement so stale rejected resources are ignored.
    if (node.blocking) {
      await waitForRequest(Promise.all(node.promises), requestSignal);
    } else {
      await waitForRequest(Promise.allSettled(node.promises), requestSignal);
    }

    // Another pending boundary can fail the stream while this deferred
    // node is waiting. Do not retry its children after the render owner has
    // been released.
    if (streamClosed) return "";

    return await runWithOwner(owner, () => resolve(node.children(), parentTag));
  }

  async function resolve(app: SSR_NODE[], parentTag?: string): Promise<string> {
    const html: string[] = [];

    for (const node of flattenSSRNodes(app)) {
      if (streamClosed) break;

      if (node instanceof SSR_ASYNC) {
        html.push(await renderAsyncNode(node, parentTag));
        continue;
      }

      if (node instanceof SSR_DEFERRED) {
        html.push(await renderDeferredNode(node, parentTag));
        continue;
      }

      if (node instanceof SSR_ERROR_BOUNDARY) {
        html.push(
          await runWithOwner(owner, () =>
            renderErrorBoundaryAsync(
              node,
              (nodes) => resolve(nodes, parentTag),
              () => requestSignal?.aborted ?? false,
              owner,
            ),
          ),
        );
        continue;
      }

      if (node instanceof SSR_TEXT) {
        html.push(renderText(node, parentTag));
        continue;
      }

      if (node instanceof SSR_COMMENT) {
        html.push(renderComment(node));
        continue;
      }

      if (node instanceof SSR_ELEMENT) {
        const children = await resolve(node.children, node.type);
        html.push(runWithOwner(owner, () => renderElement(node, children)));
      }
    }

    return joinHTMLElements(html);
  }

  async function renderInitialHTML(): Promise<void> {
    try {
      const app = runWithOwner(owner, () => resolveNode(() => $mount(App))) as unknown as SSR_NODE[];

      const html = await runWithOwner(owner, () => resolve(app));
      if (streamClosed) return;

      enqueueChunk((nextBoundaryId > 0 ? renderPatchRuntime(getNonce()) : "") + html);
      flushQueuedPatches();
    } catch (error) {
      failStream(error);
    } finally {
      await finishTask();
    }
  }

  return new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;

      if (requestSignal) {
        if (requestSignal.aborted) {
          failStream(
            requestSignal.reason ?? new DOMException("The operation was aborted.", "AbortError"),
          );
          return;
        }

        const onRequestAbort = () => {
          failStream(
            requestSignal.reason ?? new DOMException("The operation was aborted.", "AbortError"),
          );
        };
        requestSignal.addEventListener("abort", onRequestAbort, { once: true });
        removeRequestAbortListener = () =>
          requestSignal.removeEventListener("abort", onRequestAbort);
      }

      // Hold the stream open until the initial HTML has been rendered.
      pendingTasks++;
      void renderInitialHTML();
    },

    cancel() {
      streamClosed = true;
      releaseRenderOwner();
    },
  });
}

function renderPatch(id: number, html: string, nonce?: string) {
  return `<template data-patch="${id}">${html}</template><script${renderNonceAttribute(nonce)}>${APPLY_PATCH_SSR_KEY}(${id});document.currentScript.remove();</script>`;
}

function renderErrorBoundaryPatch(id: number, html: string, nonce?: string) {
  return `<template data-patch="eb-${id}">${html}</template><script${renderNonceAttribute(nonce)}>${APPLY_ERROR_BOUNDARY_PATCH_SSR_KEY}(${id});document.currentScript.remove();</script>`;
}

function renderPatchRuntime(nonce?: string): string {
  return `<script${renderNonceAttribute(nonce)}>var q=[];function f(){for(var p=1;p;){p=0;for(var i=q.length-1;i>=0;i--)if(q[i]()){q.splice(i,1);p=1}}}function u(p){q.push(p);f()}function r(s,e){var w=document.createTreeWalker(document,NodeFilter.SHOW_COMMENT),a=null,b=null;while(w.nextNode()){var n=w.currentNode;if(n.data===s)a=n;if(n.data===e)b=n}return[a,b]}function patch(t,s,e,d){u(function(){var x=document.querySelector('template[data-patch="'+t+'"]');if(!x)return false;var a=r(s,e),b=a[0],c=a[1];if(!b||!c||!c.parentNode)return false;var p=c.parentNode,n=b.nextSibling;while(n&&n!==c){var z=n.nextSibling;n.remove();n=z}p.insertBefore(x.content,c);x.remove();if(d){b.remove();c.remove()}return true})}window.${APPLY_PATCH_SSR_KEY}=function(i){patch(i,"${FALLBACK_START_SSR_MARKER}:"+i,"${FALLBACK_END_SSR_MARKER}:"+i,1)};window.${APPLY_ERROR_BOUNDARY_PATCH_SSR_KEY}=function(i){patch("eb-"+i,"${ERROR_BOUNDARY_START_SSR_MARKER}:"+i,"${ERROR_BOUNDARY_END_SSR_MARKER}:"+i,0)};document.currentScript.remove();</script>`;
}
