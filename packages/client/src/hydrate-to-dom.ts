import { createOwner, disposeOwner } from "@vynn/reactivity";
import { $cmpnt, type Renderable } from "@vynn/render";
import { deserializeResourceSnapshotValue } from "@vynn/reactivity/internal";
import { withRenderHost } from "@vynn/render/internal";
import { createDOMRenderHost } from "./dom-host";
import { HTML_NAMESPACE } from "./namespace";
import type { DOMRenderOptions, DOMRenderTarget } from "./render-to-dom";

export type DOMHydrationTarget = DOMRenderTarget | Document;

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function resolveTarget(
  target: DOMHydrationTarget,
  documentOverride?: Document,
): Element | DocumentFragment | Document {
  if (typeof target !== "string") return target;

  const documentRef = documentOverride ?? globalThis.document;
  const resolved = documentRef?.querySelector(target);
  if (!resolved) {
    throw new Error("[vynn/client]: Could not find hydration target " + JSON.stringify(target) + ".");
  }
  return resolved;
}

function getHydrationResourceValues(
  documentRef: Document,
): Record<string, unknown> | undefined {
  const view = documentRef.defaultView as (Window & { $AD?: unknown }) | null;
  const values = view?.$AD;
  if (values === null || typeof values !== "object" || Array.isArray(values)) return undefined;

  const source = values as Record<string, unknown>;
  const decoded: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(source)) {
    try {
      Object.defineProperty(decoded, key, {
        value: deserializeResourceSnapshotValue(source[key]),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } catch {
      // Ignore malformed snapshot entries and initialize those resources locally.
    }
  }

  // ResourceRuntimeAdapter consumes a snapshot slot with delete. Forward that
  // operation to the original payload so window.$AD retains its old semantics.
  return new Proxy(decoded, {
    deleteProperty(target, property) {
      Reflect.deleteProperty(source, property);
      return Reflect.deleteProperty(target, property);
    },
  });
}

/**
 * Hydrate a server-rendered application tree against its existing DOM.
 *
 * An Element or DocumentFragment target hydrates an application root.
 * A Document target hydrates the complete SSR document tree, including the
 * authored static document component. Head descendants remain opaque so
 * runtime-injected assets and static metadata are preserved.
 */
export function hydrateToDOM(
  App: () => Renderable,
  target: DOMHydrationTarget,
  options: DOMRenderOptions = {},
): () => void {
  const hydrationTarget = resolveTarget(target, options.document);
  const documentRef = hydrationTarget.nodeType === 9
    ? hydrationTarget as Document
    : hydrationTarget.ownerDocument ?? options.document ?? globalThis.document;

  if (!documentRef) {
    throw new Error("[vynn/client]: A DOM Document is required to hydrate an application.");
  }

  const session = createDOMRenderHost({
    document: documentRef,
    resourceValues: getHydrationResourceValues(documentRef),
  });
  const owner = createOwner(null);
  let mountedNodes: Node[] = [];
  let unmount: (() => void) | undefined;

  try {
    session.beginHydration(hydrationTarget);

    withRenderHost(owner, session.host, () => {
      const namespace = isElement(hydrationTarget)
        ? session.host.namespace.child(hydrationTarget.namespaceURI, hydrationTarget.localName)
        : HTML_NAMESPACE;

      mountedNodes = session.host.namespace.with(namespace, () =>
        session.host.resolveChildren(() => $cmpnt(App)({})),
      ) as Node[];
    });

    session.finishHydration();

    unmount = () => {
      try {
        disposeOwner(owner);
      } finally {
        session.dispose();
        if (hydrationTarget.nodeType === 9) {
          // The app lives inside <body>; preserve the static document shell.
          documentRef.body?.replaceChildren();
        } else {
          for (const node of mountedNodes) node.parentNode?.removeChild(node);
        }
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

    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [cause, ...cleanupErrors],
        "[vynn/client]: Initial hydration failed and Owner cleanup also failed.",
      );
    }
    throw cause;
  }

  return () => {
    if (!unmount) {
      throw new Error("[vynn/client]: The application has already been unmounted.");
    }
    const dispose = unmount;
    unmount = undefined;
    dispose();
  };
}
