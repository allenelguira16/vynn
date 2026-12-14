import { JSX } from "../jsx-runtime";
import { createOwner, disposeOwner, runWithOwner } from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { $cmpnt, isRootNode } from "../render/$cmpnt";
import { HTML_NAMESPACE, getChildDOMNamespace, withDOMNamespace } from "../render/namespace";
import { resolveNode } from "../render/resolve-node";
import { reconcileRenderedNodes } from "../render/node-range";

function removeMountedNode(node: Node): void {
  // The root Owner has already disposed every descendant lifecycle scope.
  // Clearing each mounted Element once avoids running per-slot DOM removal
  // loops for descendants that are about to leave the host together.
  if (
    (node.nodeType === Node.ELEMENT_NODE ||
      node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) &&
    "replaceChildren" in node &&
    node.hasChildNodes()
  ) {
    (node as Element | DocumentFragment).replaceChildren();
  }

  node.parentNode?.removeChild(node);
}

function preserveDocumentResources(
  previousHead: HTMLHeadElement | null,
  nextHead: HTMLHeadElement,
): void {
  if (!previousHead) return;

  for (const child of Array.from(previousHead.children)) {
    const rel = (child.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    const isLinkResource = child.localName === "link" && rel.some((value) =>
      ["stylesheet", "modulepreload", "preload", "preconnect", "dns-prefetch"].includes(value),
    );
    const isDevStyle = child.localName === "style" && child.hasAttribute("data-vite-dev-id");
    const isViteClient = child.localName === "script" &&
      child.getAttribute("type") === "module" && !!child.getAttribute("src");

    if (!isLinkResource && !isDevStyle && !isViteClient) continue;
    if (isLinkResource) {
      const href = child.getAttribute("href");
      if (href && Array.from(nextHead.querySelectorAll("link[href]")).some((link) => link.getAttribute("href") === href)) continue;
    }
    nextHead.append(child);
  }
}

/**
 * Renders the app into a DOM host.
 *
 * The returned function explicitly disposes the root Owner and removes the
 * rendered nodes. Removing DOM nodes externally does not unmount the app.
 *
 * @param App The root component to render.
 * @returns A function that unmounts the rendered app.
 */
export function renderToDOM(
  App: () => JSX.Element,
  id: Document | Element | DocumentFragment | string,
) {
  let cleanup: (() => void) | undefined;
  let mountedNodes: Node[] = [];
  let restoreDocument: (() => void) | undefined;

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
      // Capture the original document head so it can be restored on unmount.
      const initialDocumentHeadNodes =
        node instanceof Document ? Array.from(node.head?.childNodes ?? []) : undefined;

      const namespace =
        node instanceof Element
          ? getChildDOMNamespace(node.namespaceURI, node.localName)
          : HTML_NAMESPACE;
      // Execute the component exactly once. The root insertion computation
      // consumes its dynamic accessors and owns their reactive updates.
      const app = withDOMNamespace(namespace, () => $cmpnt(App)());

      if (node instanceof Document) {
        const nodes = withDOMNamespace(namespace, () => resolveNode(() => app));
        mountedNodes = nodes;
        const documentNode = node;
        const root = nodes[0];
        const markers = nodes.slice(1);

        if (
          !(root instanceof Element) ||
          root.localName !== "html" ||
          markers.some((marker) => !isRootNode(marker))
        ) {
          throw new Error(
            "[Vynn App] Rendering into a Document requires a single <html> root element.",
          );
        }

        const previousRoot = documentNode.documentElement;
        const previousHead = previousRoot?.querySelector("head");
        const previousBody = previousRoot?.querySelector("body");
        const initialHeadNodes = previousHead ? (initialDocumentHeadNodes ?? []) : [];
        const preservedBodyNodes = previousBody ? Array.from(previousBody.childNodes) : [];
        const nextHead = root.querySelector("head");
        const nextBody = root.querySelector("body");

        if (!nextHead || !nextBody) {
          throw new Error(
            "[Vynn App] Rendering into a Document requires both <head> and <body> elements.",
          );
        }

        // The authored document owns metadata. Preserve only resources Vite needs.
        preserveDocumentResources(previousHead, nextHead);

        if (previousRoot) documentNode.replaceChild(root, previousRoot);
        else node.append(root);

        // Keep pre-existing shell nodes before authored app content. Compiled
        // root lifecycle markers remain at the end of the document body.
        nextBody.prepend(...preservedBodyNodes);
        nextBody.append(...markers);


        restoreDocument = () => {
          for (const marker of markers) {
            if (marker.parentNode) {
              marker.parentNode.removeChild(marker);
            }
          }
          if (previousRoot && documentNode.documentElement === root) {
            if (previousHead) previousHead.replaceChildren(...initialHeadNodes);
            if (previousBody) previousBody.append(...preservedBodyNodes);
            documentNode.replaceChild(previousRoot, root);
          } else if (!previousRoot && documentNode.documentElement === root) {
            documentNode.removeChild(root);
          }

          // Keep the same detached-root cleanup contract as element mounts.
          root.replaceChildren();
        };
      } else {
        const parent = node;
        $renderEffect(() => {
          const nextNodes = withDOMNamespace(namespace, () => resolveNode(() => app));
          reconcileRenderedNodes(parent, mountedNodes, nextNodes, null, owner);
          mountedNodes = nextNodes;
        });
      }
      });
    } catch (error) {
      const cleanupErrors: unknown[] = [];

      try {
        disposeOwner(owner);
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }

      try {
        if (restoreDocument) {
          restoreDocument();
        } else {
          for (const mountedNode of mountedNodes) {
            removeMountedNode(mountedNode);
          }
        }
      } catch (restoreError) {
        cleanupErrors.push(restoreError);
      }

      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          "[Vynn] Initial DOM rendering failed and cleanup of the partial tree also failed.",
        );
      }

      throw error;
    }

    cleanup = () => {
      try {
        disposeOwner(owner);
      } finally {
        if (restoreDocument) {
          restoreDocument();
        } else {
          for (const mountedNode of mountedNodes) {
            removeMountedNode(mountedNode);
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
