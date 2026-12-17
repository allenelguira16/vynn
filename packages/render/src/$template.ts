import {
  getRenderHost,
  type RenderElement,
  type RenderHost,
  type RenderNode,
  type RenderTemplate,
} from "./host";

type TemplateFactory = () => RenderElement;
type TemplateFactoryKind = "createStatic" | "createDynamic";

function createTemplateAccessor<T extends RenderElement>(
  markup: string,
  kind: TemplateFactoryKind,
): () => T {
  // Compiled modules can be imported before a render starts. Resolve and
  // create the concrete host template only when the component first renders,
  // then cache it independently for each RenderHost and namespace.
  const factories = new WeakMap<RenderHost, Map<string, TemplateFactory>>();

  return () => {
    const host = getRenderHost();
    const namespace = host.namespace.current();
    let byNamespace = factories.get(host);

    if (!byNamespace) {
      byNamespace = new Map();
      factories.set(host, byNamespace);
    }

    let factory = byNamespace.get(namespace);
    if (!factory) {
      factory = host.templates[kind](markup, namespace);
      byNamespace.set(namespace, factory);
    }

    return factory() as T;
  };
}

/** Return a lazily initialized, host-scoped factory for static compiled markup. */
export function $staticTemplate<T extends RenderElement = RenderElement>(
  markup: string,
): () => T {
  return createTemplateAccessor<T>(markup, "createStatic");
}

/** Return a lazily initialized, host-scoped factory for dynamic/hydratable compiled markup. */
export function $template<T extends RenderElement = RenderElement>(
  markup: string,
): () => T {
  return createTemplateAccessor<T>(markup, "createDynamic");
}

export function $child<E extends RenderNode = RenderNode>(
  parent: RenderElement,
): E {
  return getRenderHost().templates.child(parent) as E;
}

export function $sibling<E extends RenderNode = RenderNode>(
  node: RenderNode,
  count = 1,
): E {
  return getRenderHost().templates.sibling(node, count) as E;
}

export function $claimTemplateAnchor(
  parent: RenderElement,
  id: string,
): RenderNode {
  return getRenderHost().templates.claimAnchor(parent, id);
}

export function $finishTemplate(root: RenderElement): void {
  getRenderHost().templates.finish(root);
}

/** Internal template descriptor type, useful to host implementations. */
export type { RenderTemplate };
