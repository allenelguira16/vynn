import type { JSX } from "@vynn/render";

import { runWithOwner, type Owner } from "@vynn/reactivity";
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
import {
  flattenSSRNodes,
  joinHTMLElements,
  renderAsyncUtilities,
  renderComment,
  renderElement,
  renderErrorBoundaryAsync,
  renderText,
  requestAbortReason,
  waitForRequest,
} from "./render-to-server.util";

export async function resolveString(
  App: () => JSX.Element,
  owner: Owner,
  getNonce: () => string | undefined = () => undefined,
  requestSignal?: AbortSignal,
): Promise<string> {
  if (requestSignal?.aborted) {
    throw requestAbortReason(requestSignal);
  }

  async function resolveStringBoundary(
    node: SSR_ASYNC | SSR_DEFERRED,
    parentTag?: string,
  ): Promise<string> {
    if (node instanceof SSR_DEFERRED && node.blocking) {
      await waitForRequest(Promise.all(node.promises), requestSignal);
    } else {
      await waitForRequest(Promise.allSettled(node.promises), requestSignal);
    }

    if (requestSignal?.aborted) {
      throw requestAbortReason(requestSignal);
    }

    return await runWithOwner(owner, () => resolve(node.children(), parentTag));
  }

  async function resolve(app: SSR_NODE[], parentTag?: string): Promise<string> {
    const html: string[] = [];

    for (const node of flattenSSRNodes(app)) {
      if (node instanceof SSR_ASYNC || node instanceof SSR_DEFERRED) {
        html.push(await runWithOwner(owner, () => resolveStringBoundary(node, parentTag)));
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

  const app = runWithOwner(owner, () => resolveNode(() => $mount(App))) as unknown as SSR_NODE[];
  const html = await resolve(app);
  const utilities = runWithOwner(owner, () => renderAsyncUtilities(getNonce()));

  return html + utilities;
}
