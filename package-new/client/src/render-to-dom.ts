import { createOwner, disposeOwner } from "@vynn/reactivity";
import { NotReadyError, PendingReadError } from "@vynn/reactivity/internal";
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
  let disposed = false;
  let retryGeneration = 0;

  const mount = (): void => {
    withRenderHost(owner, session.host, () => {
      const namespace = isElement(mountTarget)
        ? session.host.namespace.child(mountTarget.namespaceURI, mountTarget.localName)
        : HTML_NAMESPACE;

      const nodes = session.host.namespace.with(namespace, () =>
        session.host.resolveChildren(() => $cmpnt(App)({})),
      ) as Node[];

      mountTarget.append(...nodes);
      mountedNodes = nodes;
    });
    session.commit();
  };

  const waitForLazyRead = (promise: Promise<unknown>): void => {
    const generation = ++retryGeneration;
    const retry = (): void => {
      if (disposed || generation !== retryGeneration) return;
      try {
        mount();
      } catch (cause) {
        if (cause instanceof NotReadyError && !(cause instanceof PendingReadError)) {
          waitForLazyRead(cause.promise);
          return;
        }
        // A lazy component may fail after renderToDOM has returned. Surface
        // that error rather than leaving an unobserved rejected promise chain.
        queueMicrotask(() => { throw cause; });
      }
    };

    void Promise.resolve(promise).then(retry, retry);
  };

  try {
    mount();
  } catch (cause) {
    if (cause instanceof NotReadyError && !(cause instanceof PendingReadError)) {
      // A root-level lazy component suspends the initial mount without an
      // explicit Await boundary. Keep the root alive until its module settles.
      waitForLazyRead(cause.promise);
    } else {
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
  }

  const cleanup = (): void => {
    disposed = true;
    retryGeneration++;
    try {
      disposeOwner(owner);
    } finally {
      session.dispose();
      for (const node of mountedNodes) node.parentNode?.removeChild(node);
    }
  };
  let unmounted = false;
  return () => {
    if (unmounted) {
      throw new Error("[vynn/client]: The application has already been unmounted.");
    }
    unmounted = true;
    cleanup();
  };
}
