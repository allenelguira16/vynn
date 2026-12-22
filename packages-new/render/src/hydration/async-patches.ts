import { deserializeServerFunctionValue } from "@vynn-new/server-functions/serialization";
import { findHydrationRangeEnd } from "../dom/range.js";

const patchSelector = 'template[data-vynn-async-patch]';

export interface AsyncBoundaryPatchContext {
  readonly value: unknown;
  readonly hasValue: boolean;
  readonly kind: "value" | "error" | "caught";
  /** Replaces the boundary's current contents with this patch exactly once. */
  replace(): void;
}

export type AsyncBoundaryPatchDisposition = "adopt" | "display" | "ignore";
export type AsyncBoundaryHydrator = (
  patch: AsyncBoundaryPatchContext
) => AsyncBoundaryPatchDisposition;

const hydrators = new Map<string, AsyncBoundaryHydrator>();

/** Register the client-side owner for one server-generated async boundary id. */
export function registerAsyncBoundaryHydrator(
  id: string,
  hydrate: AsyncBoundaryHydrator
): () => void {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new TypeError("[Vynn hydration] Invalid async boundary id.");
  }

  if (hydrators.has(id)) {
    throw new Error("[Vynn hydration] Duplicate async boundary id: " + id + ".");
  }

  hydrators.set(id, hydrate);
  return () => {
    if (hydrators.get(id) === hydrate) hydrators.delete(id);
  };
}

function findTemplateElements(root: ParentNode): HTMLTemplateElement[] {
  return Array.from(root.querySelectorAll("template")).filter(
    (element): element is HTMLTemplateElement =>
      element.namespaceURI === "http://www.w3.org/1999/xhtml" &&
      element.localName === "template"
  );
}

function findBoundaryStart(root: ParentNode, id: string): Comment | null {
  const node = root as Node;
  const document =
    node.nodeType === 9
      ? node as Document
      : node.ownerDocument ?? globalThis.document;
  const walker = document.createTreeWalker(node, 128);
  let current = walker.nextNode();

  while (current) {
    const comment = current as Comment;
    if (comment.data === "vynn:" + id) return comment;
    current = walker.nextNode();
  }

  // A template's content is a detached fragment, not a descendant in the
  // ordinary DOM tree. Search each inert fragment recursively as well.
  for (const template of findTemplateElements(root)) {
    const found = findBoundaryStart(template.content, id);
    if (found) return found;
  }

  return null;
}

function collectAsyncPatches(root: ParentNode, output: HTMLTemplateElement[] = []): HTMLTemplateElement[] {
  output.push(...Array.from(root.querySelectorAll(patchSelector)) as HTMLTemplateElement[]);

  for (const template of findTemplateElements(root)) {
    collectAsyncPatches(template.content, output);
  }

  return output;
}

function readPatchValue(patch: HTMLTemplateElement): {
  readonly value: unknown;
  readonly hasValue: boolean;
  readonly kind: "value" | "error" | "caught";
} {
  const encoded = patch.getAttribute("data-vynn-async-value");
  if (encoded === null) {
    return {
      value: undefined,
      hasValue: false,
      kind: patch.getAttribute("data-vynn-async-kind") === "caught"
        ? "caught"
        : patch.getAttribute("data-vynn-async-kind") === "error"
          ? "error"
          : "value"
    };
  }

  try {
    const parsed: unknown = JSON.parse(encoded);
    return {
      value: deserializeServerFunctionValue(parsed),
      hasValue: true,
      kind: patch.getAttribute("data-vynn-async-kind") === "caught"
        ? "caught"
        : patch.getAttribute("data-vynn-async-kind") === "error"
          ? "error"
          : "value"
    };
  } catch {
    // A client without a matching custom codec can still display the streamed
    // HTML and let its own async value construct the interactive subtree.
    return {
      value: undefined,
      hasValue: false,
      kind: patch.getAttribute("data-vynn-async-kind") === "caught"
        ? "caught"
        : patch.getAttribute("data-vynn-async-kind") === "error"
          ? "error"
          : "value"
    };
  }
}

function applyPatch(root: ParentNode, patch: HTMLTemplateElement): boolean {
  const id = patch.getAttribute("data-vynn-async-patch");
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return false;

  const start = findBoundaryStart(root, id);
  if (!start) return false;

  const end = findHydrationRangeEnd(start);
  if (!end || !start.parentNode || start.parentNode !== end.parentNode) return false;

  const parent = start.parentNode;
  let replaced = false;
  const replace = (): void => {
    if (replaced) return;
    let current = start.nextSibling;
    while (current && current !== end) {
      const next = current.nextSibling;
      parent.removeChild(current);
      current = next;
    }
    parent.insertBefore(patch.content, end);
    replaced = true;
  };

  const hydrator = hydrators.get(id);
  if (hydrator) {
    const payload = readPatchValue(patch);
    const disposition = hydrator({ ...payload, replace });

    if (disposition === "ignore") {
      patch.remove();
      return true;
    }

    // Hydrators can replace before activating their reactive branch. If no
    // adoption was possible, keep the streamed server HTML visible until the
    // client value resolves and can build its own reactive subtree.
    if (!replaced) replace();
    patch.remove();
    return true;
  }

  replace();
  patch.remove();
  return true;
}

/**
 * Applies completed server Await patches to their matching marker ranges.
 * Unmatched patches remain in place until their parent boundary is inserted.
 */
export function applyAsyncPatches(root: ParentNode): number {
  let applied = 0;
  let progressed = true;

  while (progressed) {
    progressed = false;
    const patches = collectAsyncPatches(root);

    for (const patch of patches) {
      if (applyPatch(root, patch)) {
        applied++;
        progressed = true;
      }
    }
  }

  return applied;
}

/** Observes later stream chunks and applies newly arrived Await patches. */
export function observeAsyncPatches(root: ParentNode): () => void {
  if (typeof MutationObserver === "undefined") return () => undefined;

  const observer = new MutationObserver(() => {
    applyAsyncPatches(root);
    observeReachableTemplateContents();
  });

  const observeReachableTemplateContents = (): void => {
    // Rebuild the observed target set after mutations. This picks up newly
    // inserted templates and releases detached template-content fragments.
    observer.disconnect();
    const observed = new Set<Node>();

    const observe = (container: ParentNode): void => {
      const node = container as Node;
      if (observed.has(node)) return;
      observed.add(node);
      observer.observe(node, { childList: true, subtree: true });

      for (const template of findTemplateElements(container)) {
        observe(template.content);
      }
    };

    observe(root);
  };

  observeReachableTemplateContents();
  return () => observer.disconnect();
}
