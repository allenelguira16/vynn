import { createOwner, disposeOwner, runWithOwner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { getHeadContext, getHeadWinners, type HeadEntry } from "../context/head-context";
import { escapeHTML, renderNodes } from "./serialize";
import { resolveSSRChild } from "./nodes";
import { initializeSSRModuleContext } from "../context/ssr-modules";
import {
  initializeSSRRequestContext,
  type SSRRequestContextOptions,
  type SSRResponseContext
} from "../context/ssr-request-context";

export type RenderMode = "string";

export type RenderToServerOptions = SSRRequestContextOptions;

export type ServerHead = {
  render(): string;
};

export type RenderToServerResult = {
  body: string;
  head: ServerHead;
  modules: Set<string>;
  response: SSRResponseContext;
};

export type ServerComponent<P = void> = (props: P) => unknown;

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

function renderHead(entries: HeadEntry[]): string {
  return entries.map(renderHeadEntry).join("");
}

/**
 * Renders a component tree to HTML using the server-node runtime.
 *
 * Streaming is intentionally a separate adapter. This API waits for nested
 * async nodes and returns the settled HTML string plus document-head entries.
 */
export async function renderToServer<P>(
  component: ServerComponent<P>,
  props?: P,
  options: RenderToServerOptions = {}
): Promise<RenderToServerResult> {
  if (typeof component !== "function") {
    throw new TypeError("[vynn/core] renderToServer() requires a component function.");
  }

  const initialSignal = options.signal ?? options.request?.signal;
  if (initialSignal?.aborted) {
    throw initialSignal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  const owner = createOwner(null);
  const requestContext = initializeSSRRequestContext(owner, options);
  const modules = initializeSSRModuleContext(owner);

  try {
    const nodes = runWithOwner(owner, () =>
      resolveSSRChild(() => untrack(() => component(props as P)))
    );

    const body = await renderNodes(nodes, requestContext.signal);
    const headContext = getHeadContext(owner);
    const headMarkup = renderHead(getHeadWinners(headContext));
    return {
      body,
      head: { render: () => headMarkup },
      modules,
      response: requestContext.response
    };
  } finally {
    disposeOwner(owner);
  }
}
