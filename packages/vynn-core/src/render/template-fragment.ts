const hydratedFragmentNodes = new WeakMap<DocumentFragment, () => Node[]>();

/** Associates a rootless template with the original nodes claimed during hydration. */
export function setHydratedTemplateFragmentNodes(
  fragment: DocumentFragment,
  resolve: () => Node[],
): void {
  hydratedFragmentNodes.set(fragment, resolve);
}

/** Returns claimed SSR nodes for a hydrated fragment, or undefined for a normal fragment. */
export function getHydratedTemplateFragmentNodes(
  fragment: DocumentFragment,
): Node[] | undefined {
  return hydratedFragmentNodes.get(fragment)?.();
}
