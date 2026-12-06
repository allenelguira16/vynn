import {
  ASYNC_DATA_SSR_KEY,
  EMPTY_TEXT_SSR_MARKER,
  ERROR_BOUNDARY_DATA_SSR_KEY,
  ERROR_BOUNDARY_START_SSR_MARKER,
  ERROR_BOUNDARY_END_SSR_MARKER,
  TEXT_SSR_SEPARATOR,
  RAW_HTML_SSR_ATTRIBUTE,
} from "../const";
import { getAsyncResourceValues } from "../runtime/async/runtime";
import { getErrorBoundaryValues } from "../context/error-boundary";
import { assertSafeAttributeName } from "../render/attribute-name";
import { assertSafeURLAttribute } from "../render/safe-url";
import {
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_ERROR_BOUNDARY,
  type SSR_NODE,
  SSR_TEXT,
} from "../render/resolve-node";
import { serializeAsyncHydrationValue } from "../runtime/async/serialization";
import { renderNonceAttribute } from "./render-script";
import { escapeHtml } from "../utils/escape-html";

const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

export function requestAbortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

export function waitForRequest<T>(
  promise: PromiseLike<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return Promise.resolve(promise);

  if (signal.aborted) {
    // The aggregate may still reject after the request is gone. Keep it handled.
    void Promise.resolve(promise).catch(() => undefined);
    return Promise.reject(requestAbortReason(signal));
  }

  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(requestAbortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    Promise.resolve(promise).then(
      value => {
        cleanup();
        if (signal.aborted) reject(requestAbortReason(signal));
        else resolve(value);
      },
      error => {
        cleanup();
        reject(error);
      },
    );
  });
}

const rawTextElements = new Set([
  "script", "style", "xmp", "iframe", "noembed", "noframes", "noscript",
]);

export function renderText(node: SSR_TEXT) {
  const parentTag = node.parent?.type.toLowerCase();

  if (parentTag && rawTextElements.has(parentTag)) {
    if (node.value === "") return "";
    const closingTag = new RegExp(`</${parentTag}(?=[\\t\\n\\f\\r />])`, "i");
    if (closingTag.test(node.value)) {
      throw new Error(
        `[vynn]: Raw-text content cannot contain its closing </${parentTag}> tag.`,
      );
    }
    return node.value;
  }

  return node.value === "" ? `<!--${EMPTY_TEXT_SSR_MARKER}-->` : escapeHtml(node.value);
}

export function renderErrorBoundaryRange(id: number, html: string): string {
  return `<!--${ERROR_BOUNDARY_START_SSR_MARKER}:${id}-->${html}<!--${ERROR_BOUNDARY_END_SSR_MARKER}:${id}-->`;
}

export function flattenSSRNodes(nodes: SSR_NODE[]): SSR_NODE[] {
  return nodes.flat(Infinity).filter(Boolean) as SSR_NODE[];
}

export function renderComment(node: SSR_COMMENT): string {
  return "<!--" + node.value + "-->";
}

export function renderElement(node: SSR_ELEMENT, children: string): string {
  return renderNode({
    type: node.type,
    attributes: node.attributes,
    innerHTML: node.innerHTML,
    children,
  });
}

export async function renderErrorBoundaryAsync(
  node: SSR_ERROR_BOUNDARY,
  resolve: (nodes: SSR_NODE[]) => Promise<string>,
  shouldPropagateError?: (error: unknown) => boolean,
): Promise<string> {
  if (node.error) {
    return renderErrorBoundaryRange(node.id, await resolve(node.fallback()));
  }

  try {
    return renderErrorBoundaryRange(node.id, await resolve(node.children()));
  } catch (error) {
    if (
      shouldPropagateError?.(error) ||
      !(error instanceof Error) ||
      node.errorBoundary?.(error) !== node
    ) {
      throw error;
    }

    return renderErrorBoundaryRange(node.id, await resolve(node.fallback()));
  }
}

export function renderNode(props: {
  type: string;
  attributes: SSR_ELEMENT["attributes"];
  innerHTML?: string;
  children: string;
}) {
  let attributes = Object.entries(props.attributes)
    .map(([key, value]) => {
      assertSafeAttributeName(key);
      assertSafeURLAttribute(key, value, props.type);
      return `${key}="${escapeHtml(value)}"`;
    })
    .join(" ");
  attributes = attributes ? ` ${attributes}` : "";

  const hasRawHTML = props.innerHTML !== undefined;

  if (voidElements.has(props.type)) {
    if (props.children.length > 0 || hasRawHTML) {
      console.warn(
        `[vynn]: <${props.type}> is a void element and cannot have children or raw HTML therefore it will ignore the content`,
      );
    }

    return `<${props.type}${attributes}>`;
  } else {
    const marker = hasRawHTML ? ` ${RAW_HTML_SSR_ATTRIBUTE}=""` : "";
    const children = props.innerHTML !== undefined ? props.innerHTML : props.children;
    const tagName = props.type.toLowerCase();
    const startsWithNewline = children.charCodeAt(0) === 10 || children.charCodeAt(0) === 13;
    const content = (tagName === "pre" || tagName === "listing") && startsWithNewline
      ? String.fromCharCode(10) + children
      : children;

    return `<${props.type}${attributes}${marker}>${content}</${props.type}>`;
  }
}

export function joinHTMLElements(html: string[]): string {
  const result: string[] = [];

  for (let i = 0; i < html.length; i++) {
    const current = html[i];
    const next = html[i + 1];

    result.push(current);

    if (current && next && hasNoHTMLTags(current) && hasNoHTMLTags(next)) {
      result.push(`<!--${TEXT_SSR_SEPARATOR}-->`);
    }
  }

  return result.join("");
}

export function hasNoHTMLTags(str: string) {
  // Matches anything inside <...>
  const htmlTagRegex = /<[^>]+>/g;
  return !htmlTagRegex.test(str);
}

export function renderAsyncUtilities(nonce?: string) {
  const asyncValues = getAsyncResourceValues();
  const errorValues = getErrorBoundaryValues();

  // Empty hydration registries need no client bootstrap script. The client
  // readers already handle missing globals, so keep plain SSR output free of
  // an otherwise empty inline script.
  if (
    (!asyncValues || Object.keys(asyncValues).length === 0) &&
    (!errorValues || errorValues.length === 0)
  ) {
    return "";
  }

  const encodedAsyncValues: Record<string, unknown> = Object.fromEntries(
    Object.entries(asyncValues ?? {}).map(([key, value]) => [
      key,
      serializeAsyncHydrationValue(value),
    ]),
  );

  const values = {
    async: serializeForInlineScript(encodedAsyncValues),
    error: serializeForInlineScript(errorValues),
  };
  return `<script${renderNonceAttribute(nonce)}>${ASYNC_DATA_SSR_KEY}=${values.async};${ERROR_BOUNDARY_DATA_SSR_KEY}=${values.error};document.currentScript.remove();</script>`.replaceAll(
    "\n",
    "",
  );
}

function serializeForInlineScript(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
