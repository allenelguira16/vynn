import { createOwner, disposeOwner } from "@vynn/reactivity";
import { $cmpnt, type Renderable } from "@vynn/render";
import { withRenderHost } from "@vynn/render/internal";
import { createDOMRenderHost } from "./dom-host";
import { HTML_NAMESPACE } from "./namespace";

export type DOMRenderTarget = Element | DocumentFragment | string;
export type DOMRenderOptions = { document?: Document };

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function resolveTarget(
  target: DOMRenderTarget,
  documentOverride?: Document,
): Element | DocumentFragment {
  if (typeof target !== "string") {
    if (target.nodeType === 9) {
      throw new Error(
        "[vynn/client]: A Document is not an application mount target. " +
        "Pass an application root Element or DocumentFragment; the document shell is rendered separately.",
      );
    }
    return target;
  }

  const documentRef = documentOverride ?? globalThis.document;
  const resolved = documentRef?.querySelector(target);
  if (!resolved) {
    throw new Error("[vynn/client]: Could not find render target " + JSON.stringify(target) + ".");
  }
  return resolved;
}

/** Mount a Vynn application into an existing application root and return unmount. */
export function renderToDOM(
  App: () => Renderable,
  target: DOMRenderTarget,
  options: DOMRenderOptions = {},
): () => void {
  const mountTarget = resolveTarget(target, options.document);
  const documentRef = mountTarget.ownerDocument ?? options.document ?? globalThis.document;

  if (!documentRef) {
    throw new Error("[vynn/client]: A DOM Document is required to mount an application.");
  }

  const session = createDOMRenderHost({ document: documentRef });
  const owner = createOwner(null);
  let mountedNodes: Node[] = [];
  let cleanup: (() => void) | undefined;

  try {
    withRenderHost(owner, session.host, () => {
      const namespace = isElement(mountTarget)
        ? session.host.namespace.child(mountTarget.namespaceURI, mountTarget.localName)
        : HTML_NAMESPACE;

      mountedNodes = session.host.namespace.with(namespace, () =>
        session.host.resolveChildren(() => $cmpnt(App)({})),
      ) as Node[];

      mountTarget.append(...mountedNodes);
    });

    session.commit();
    cleanup = () => {
      try {
        disposeOwner(owner);
      } finally {
        session.dispose();
        for (const node of mountedNodes) node.parentNode?.removeChild(node);
      }
    };
  } catch (cause) {
    const cleanupErrors: unknown[] = [];
    try {
      disposeOwner(owner);
    } catch (error) {
      cleanupErrors.push(error);
    }
    session.dispose();

    try {
      for (const node of mountedNodes) {
        if (node.parentNode === mountTarget) mountTarget.removeChild(node);
      }
    } catch (error) {
      cleanupErrors.push(error);
    }

    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [cause, ...cleanupErrors],
        "[vynn/client]: Initial DOM rendering failed and rollback also failed.",
      );
    }
    throw cause;
  }

  return () => {
    if (!cleanup) {
      throw new Error("[vynn/client]: The application has already been unmounted.");
    }
    const dispose = cleanup;
    cleanup = undefined;
    dispose();
  };
}
