import type { ServerRenderedLazyRange } from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";

import { $renderEffectInternal } from "@vynn/reactivity";
import {
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import { hasRegisteredOwnerNode, registerOwnerNode } from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { resolveNode, resolveSSRChild } from "./resolve-node";
import {
  getRenderNodeParent,
  reconcileNodeRange,
  registerNodeRange,
  removeNodeRange,
} from "./node-range";

export { removeRenderedNode, replaceRenderedNode } from "./node-range";

/**
 * Generic dynamic range retained for structural call sites that have not yet
 * moved their rendering effects into the owning construct.
 */
export function $nodes(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
  rangeOwner?: Owner,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(renderChild) as unknown as JSX.Element;
  }

  const hostNodes = getRenderHostOrUndefined()?.nodes;
  const createTextNode = (value: string): Node =>
    (hostNodes?.createText(value) ?? document.createTextNode(value)) as Node;

  const start = existingRange?.start ?? createTextNode("");
  const end = existingRange?.end ?? createTextNode("");
  const owner = rangeOwner ?? createOwner(getOwner(), { identity: false });

  registerNodeRange(start, end);
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  let nodes: Node[] = existingRange?.nodes ?? [];
  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }

  let revision = 0;

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      const nextNodes = resolveNode(renderChild);
      for (const node of nextNodes) {
        if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
      }

      nodes = nextNodes;
      const currentRevision = ++revision;
      const commit = () => {
        if (owner.disposed || currentRevision !== revision) return;
        reconcileNodeRange(start, end, nextNodes, owner);
      };

      if (getRenderNodeParent(end)) commit();
      else queueMicrotask(commit);
    }),
  );

  getOwnerCleanups(owner).push(() => removeNodeRange(start, end, owner));

  return [start, ...nodes, end];
}
