import type { JSX } from "../jsx-runtime";
import type { ServerRenderedLazyRange } from "../client/hydration-runtime";

import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "@vynn/reactivity";
import { $renderEffectInternal } from "@vynn/reactivity";
import { hasRegisteredOwnerNode, registerOwnerNode } from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { resolveNode } from "./resolve-node";
import {
  getRenderNodeParent,
  reconcileNodeRange,
  registerNodeRange,
  removeNodeRange,
} from "./node-range";

/**
 * Creates the client-side DOM range for a Lazy component.
 *
 * Lazy ranges have their own SSR marker pair and hydration claim scope, so
 * they stay separate from ordinary parent-owned JSX child slots.
 *
 * @internal
 */
export function createLazyRange(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
  onRendered?: () => void,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const owner = createOwner(getOwner(), { identity: false });
  const hostNodes = getRenderHostOrUndefined()?.nodes;
  const createTextNode = () =>
    (hostNodes?.createText("") ?? document.createTextNode("")) as Node;
  const start = existingRange?.start ?? createTextNode();
  const end = existingRange?.end ?? createTextNode();

  registerNodeRange(start, end);
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  let nodes: Node[] = existingRange?.nodes ?? [];
  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }

  getOwnerCleanups(owner).push(() => removeNodeRange(start, end, owner));

  let revision = 0;

  try {
    runWithOwner(owner, () =>
      $renderEffectInternal(() => {
        const nextNodes = resolveNode(() => withDOMNamespace(namespace, child));
        onRendered?.();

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
  } catch (error) {
    try {
      disposeOwner(owner);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "[Vynn] A lazy range failed to render and its cleanup also failed.",
      );
    }
    throw error;
  }

  return [start, ...nodes, end] as JSX.Element;
}
