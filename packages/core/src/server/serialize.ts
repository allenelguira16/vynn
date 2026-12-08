import { NotReadyError } from "../reactivity/async/not-ready-error";
import {
  SSR_ASYNC,
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_ERROR_BOUNDARY,
  SSR_TEXT,
  type SSR_NODE
} from "./nodes";

const EMPTY_TEXT_MARKER = "$0";
const RAW_HTML_ATTRIBUTE = "data-vynn-raw-html";
const RCDATA_ELEMENTS = new Set(["title", "textarea"]);

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);



export function escapeHTML(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeComment(value: string): string {
  return value.replace(/--/g, "- -").replace(/-$/g, "- ");
}

function renderText(node: SSR_TEXT): string {
  return node.value === "" ? "<!--" + EMPTY_TEXT_MARKER + "-->" : escapeHTML(node.value);
}

function renderComment(node: SSR_COMMENT): string {
  return "<!--" + escapeComment(node.value) + "-->";
}

function renderElement(node: SSR_ELEMENT, children: string): string {
  const attributes: string[] = [];

  for (const [name, value] of Object.entries(node.attributes)) {
    if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) {
      throw new Error("[vynn/core] Invalid SSR attribute name: " + name);
    }

    attributes.push(name + '="' + escapeHTML(value) + '"');
  }

  if (node.innerHTML !== undefined) {
    attributes.push(RAW_HTML_ATTRIBUTE + '=""');
  }

  const suffix = attributes.length ? " " + attributes.join(" ") : "";
  const tag = node.type;
  if (VOID_ELEMENTS.has(tag.toLowerCase())) {
    if (node.innerHTML !== undefined || node.rawTextContent !== undefined || children !== "") {
      throw new Error("[vynn/core] A void element cannot have children or raw HTML: <" + tag + ">.");
    }
    return "<" + tag + suffix + ">";
  }

  const content = node.innerHTML !== undefined
    ? node.innerHTML
    : node.rawTextContent !== undefined
      ? node.rawTextContent
      : children;
  return "<" + tag + suffix + ">" + content + "</" + tag + ">";
}

async function renderNode(
  node: SSR_NODE,
  signal?: AbortSignal,
  rcdata = false
): Promise<string> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  if (node instanceof SSR_TEXT) return rcdata ? escapeHTML(node.value) : renderText(node);
  if (node instanceof SSR_COMMENT) return rcdata ? "" : renderComment(node);

  if (node instanceof SSR_ASYNC) {
    const pending = [...node.promises];

    while (true) {
      await waitForPromises(pending, signal);

      try {
        return await renderNodes(node.children(), signal, rcdata);
      } catch (error) {
        if (!(error instanceof NotReadyError)) throw error;
        pending.push(error.promise);
      }
    }
  }

  if (node instanceof SSR_ERROR_BOUNDARY) {
    try {
      return await renderNodes(node.children(), signal, rcdata);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return await renderNodes(node.fallback(error), signal, rcdata);
    }
  }

  if (node instanceof SSR_ELEMENT) {
    if (rcdata) {
      if (node.innerHTML !== undefined) return escapeHTML(node.innerHTML);
      if (node.rawTextContent !== undefined) return escapeHTML(node.rawTextContent);
      return await renderNodes(node.children, signal, true);
    }

    const children = await renderNodes(
      node.children,
      signal,
      RCDATA_ELEMENTS.has(node.type.toLowerCase())
    );
    return renderElement(node, children);
  }

  throw new TypeError("[vynn/core] Unknown SSR node.");
}

async function waitForPromises(promises: Promise<unknown>[], signal?: AbortSignal): Promise<void> {
  const all = Promise.allSettled(promises);

  if (!signal) {
    await all;
    return;
  }

  if (signal.aborted) {
    void all.catch(() => undefined);
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    all.then(
      () => {
        cleanup();
        if (signal.aborted) reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
        else resolve();
      },
      error => {
        cleanup();
        reject(error);
      }
    );
  });
}

export async function renderNodes(
  nodes: SSR_NODE[],
  signal?: AbortSignal,
  rcdata = false
): Promise<string> {
  const output: string[] = [];
  let previousWasText = false;

  for (const node of nodes) {
    const currentIsText = node instanceof SSR_TEXT;
    if (!rcdata && previousWasText && currentIsText) output.push("<!--/-->");
    output.push(await renderNode(node, signal, rcdata));
    previousWasText = currentIsText;
  }

  return output.join("");
}
