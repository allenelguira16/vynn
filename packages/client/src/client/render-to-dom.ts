import type { JSX } from "@vynn/render";
import { createOwner, disposeOwner } from "@vynn/reactivity";
import { withRenderHost } from "@vynn/render";
import { createDOMRenderHost } from "./render-host";
import { $cmpnt } from "@vynn/render";
import { $insert } from "@vynn/render";
import { HTML_NAMESPACE, getChildDOMNamespace, withDOMNamespace } from "@vynn/render";
import { resolveNode } from "@vynn/render";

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
      const documentRef = node instanceof Document ? node : node.ownerDocument ?? document;
      withRenderHost(owner, createDOMRenderHost(documentRef), () => {
        // Capture the original document head so it can be restored on unmount.
        const initialDocumentHeadNodes =
          node instanceof Document ? Array.from(node.head?.childNodes ?? []) : undefined;

        if (node instanceof Document) {
          const nodes = withDOMNamespace(
            HTML_NAMESPACE,
            () => resolveNode($cmpnt(App)),
          );
          mountedNodes = nodes;

          const documentNode = node;
          const root = nodes[0];

          if (
            nodes.length !== 1 ||
            !(root instanceof Element) ||
            root.localName !== "html"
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

          // Prepare rollback before moving any shell resources or replacing the document.
          restoreDocument = () => {
            if (previousHead) previousHead.replaceChildren(...initialHeadNodes);
            if (previousBody) previousBody.append(...preservedBodyNodes);

            if (previousRoot && documentNode.documentElement === root) {
              documentNode.replaceChild(previousRoot, root);
            } else if (!previousRoot && documentNode.documentElement === root) {
              documentNode.removeChild(root);
            }
          };

          // The authored document owns metadata. Preserve only resources Vite needs.
          preserveDocumentResources(previousHead, nextHead);

          if (previousRoot) documentNode.replaceChild(root, previousRoot);
          else documentNode.append(root);

          // Keep pre-existing shell nodes before authored app content.
          nextBody.prepend(...preservedBodyNodes);
        } else if (node instanceof Element) {
          withDOMNamespace(
            getChildDOMNamespace(node.namespaceURI, node.localName),
            () => $insert(node, $cmpnt(App)),
          );
        } else {
          // DocumentFragment mounts retain eager ownership because appending
          // the fragment moves its children out of the fragment itself.
          mountedNodes = withDOMNamespace(
            HTML_NAMESPACE,
            () => resolveNode($cmpnt(App)),
          );
          node.append(...mountedNodes);
        }
      });
    } catch (error) {
      const cleanupErrors: unknown[] = [];

      try {
        disposeOwner(owner);
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }

      // Initial rendering can fail after DOM nodes or document resources have moved.
      // Roll back those mutations before rethrowing the original failure.
      try {
        if (restoreDocument) {
          restoreDocument();
        } else if (node instanceof Document) {
          const root = mountedNodes[0];
          if (root && node.documentElement === root) node.removeChild(root);
        } else {
          for (const mountedNode of mountedNodes) {
            if (mountedNode.parentNode === node) node.removeChild(mountedNode);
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
