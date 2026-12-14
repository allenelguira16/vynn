import { EMPTY_TEXT_SSR_MARKER } from "../const";
import { initializeAsyncHydrationRuntime } from "../resource/hydration";
import { JSX } from "../jsx-runtime";
import { createOwner, disposeOwner, runWithOwner } from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { setStaticTemplateHydrator } from "../render/$template";
import { HTML_NAMESPACE, getChildDOMNamespace, withDOMNamespace } from "../render/namespace";
import { resolveNode } from "../render/resolve-node";
import { reconcileRenderedNodes } from "../render/node-range";
import { $cmpnt } from "../render/$cmpnt";
import {
  claimHydrationElement,
  claimHydrationText,
  isHydrationClaimActive,
  withHydration,
} from "./hydration";
import {
  isHydrationElementCompatible,
  synchronizeHydrationText,
} from "./hydration-diagnostics";

function hydrateStaticTemplate(root: Element): Element {
  if (!isHydrationClaimActive()) return root;

  const claimedRoot = claimHydrationElement<Element>(root.localName);
  if (!claimedRoot) return root;

  const parent = claimedRoot.parentNode;
  const nextSibling = claimedRoot.nextSibling;
  let compatible = isHydrationElementCompatible(
    claimedRoot,
    root.localName,
    root.namespaceURI,
  );

  const claimChildren = (expectedParent: Node, serverParent: Node): void => {
    // The authored document head is managed by the document shell. Its
    // descendants are not part of the body-level application claim queues.
    if (expectedParent instanceof Element && expectedParent.localName === "head") return;

    let child = expectedParent.firstChild;
    let serverChild = serverParent.firstChild;

    while (child) {
      const next = child.nextSibling;
      const serverNext = serverChild?.nextSibling ?? null;

      if (child.nodeType === Node.ELEMENT_NODE) {
        const expected = child as Element;
        const actual = serverChild instanceof Element ? serverChild : undefined;
        const claimed = claimHydrationElement<Element>(expected.localName, actual);

        if (
          !isHydrationElementCompatible(
            claimed,
            expected.localName,
            expected.namespaceURI,
          )
        ) {
          compatible = false;
        }

        // Static templates contain no dynamic slots, so their descendant
        // structure can be paired directly with the claimed server subtree.
        if (claimed) claimChildren(expected, claimed);
      } else if (child.nodeType === Node.TEXT_NODE) {
        const actual = serverChild instanceof Text ? serverChild : undefined;
        if (
          !synchronizeHydrationText(
            claimHydrationText(actual),
            child.nodeValue ?? "",
          )
        ) {
          compatible = false;
        }
      } else if (
        child.nodeType === Node.COMMENT_NODE &&
        (child as Comment).data === EMPTY_TEXT_SSR_MARKER
      ) {
        const actual = serverChild instanceof Text ? serverChild : undefined;
        if (!claimHydrationText(actual)) compatible = false;
      }

      child = next;
      serverChild = serverNext;
    }
  };

  claimChildren(root, claimedRoot);

  if (compatible && claimedRoot) return claimedRoot;

  if (parent) {
    if (claimedRoot.parentNode === parent) {
      parent.replaceChild(root, claimedRoot);
    } else {
      parent.insertBefore(
        root,
        nextSibling?.parentNode === parent ? nextSibling : null,
      );
    }
  }

  return root;
}

// Installed only in client bundles that include hydrateToDOM. It remains
// inert outside an active root or lazy-boundary hydration pass.
setStaticTemplateHydrator(hydrateStaticTemplate);

/**
 * Hydrates an app into an existing DOM host.
 *
 * The returned function explicitly disposes the root Owner and removes the
 * hydrated nodes. Removing DOM nodes externally does not unmount the app.
 *
 * @param App The root component to hydrate.
 * @returns A function that unmounts the hydrated app.
 */
export function hydrateToDOM(
  App: () => JSX.Element,
  id: Document | Element | DocumentFragment | string,
) {
  let cleanup: (() => void) | undefined;
  let mountedNodes: Node[] = [];

  let node: Document | DocumentFragment | Element | null;

  if (id instanceof Element || id instanceof DocumentFragment) {
    node = id;
  } else if (id instanceof Document) {
    node = id;
  } else {
    node = document.querySelector(id) as typeof node;
  }

  if (node instanceof Document || node instanceof Element || node instanceof DocumentFragment) {
    const owner = createOwner();

    try {
      runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();

        const namespace =
          node instanceof Element
            ? getChildDOMNamespace(node.namespaceURI, node.localName)
            : HTML_NAMESPACE;

        withHydration(() => {
          // Evaluate App once while hydration claims are active. Render memos
          // eagerly resolve their initial nodes here, preserving claim order.
          const app = withDOMNamespace(namespace, () => $cmpnt(App)());

          if (node instanceof Document) {
            const nextNodes = withDOMNamespace(namespace, () => resolveNode(() => app));
            const rendersDocumentElement = nextNodes.includes(node.documentElement);

            // A normal application root is mounted in <body>. Full-document
            // components already return the existing <html> node and must
            // leave the document shell in place.
            if (!rendersDocumentElement) {
              const parent = node.body ?? node.documentElement;
              if (parent) {
                reconcileRenderedNodes(parent, mountedNodes, nextNodes, null, owner);
              }
            }

            mountedNodes = nextNodes;
            return;
          }

          const parent = node;
          $renderEffect(() => {
            const nextNodes = withDOMNamespace(namespace, () => resolveNode(() => app));
            reconcileRenderedNodes(parent, mountedNodes, nextNodes, null, owner);
            mountedNodes = nextNodes;
          });
        }, node);

      });
    } catch (error) {
      // A failed initial hydration is not a mounted tree. Dispose the partial
      // owner before rethrowing so registered lifecycle cleanup still runs.
      try {
        disposeOwner(owner);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "[Vynn] Hydration failed and cleanup of the partial tree also failed.",
        );
      }

      throw error;
    }

    cleanup = () => {
      try {
        disposeOwner(owner);
      } finally {
        if (node instanceof Document) {
          // Keep the document shell valid while removing the hydrated app body.
          while (node.body?.firstChild) {
            node.body.removeChild(node.body.firstChild);
          }
        } else {
          for (const mountedNode of mountedNodes) {
            mountedNode.parentNode?.removeChild(mountedNode);
          }
        }
      }
    };
  } else {
    throw new Error("Node must be a Document, Element, or DocumentFragment");
  }

  return (): void => {
    if (!cleanup) {
      throw new Error("Can only unmount if the app is mounted");
    }

    const dispose = cleanup;
    cleanup = undefined;
    dispose();
  };
}
