import type { JSX } from "../jsx-runtime";

import {
  $renderEffectInternal,
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { runChildAccessor } from "./$bind-context";

type ChildResolver = (value: JSX.Element) => Node[];

function getNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertNodeBefore(parent: Node, node: Node, before: Node | null): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (
    operations &&
    operations.isNode(parent) &&
    operations.isNode(node) &&
    (before === null || operations.isNode(before))
  ) {
    operations.insertBefore(parent, node, before);
    return;
  }
  parent.insertBefore(node, before);
}

function createTextNode(value = ""): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText(value) : document.createTextNode(value)) as Text;
}

function setTextNode(node: Text, value: string): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) operations.setText(node, value);
  else node.data = value;
}

function isTextNode(node: Node | undefined): node is Text {
  if (!node) return false;
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.kind(node) === "text";
  return node.nodeType === Node.TEXT_NODE;
}

function isScalarChild(value: unknown): value is string | number | null | undefined | false {
  return (
    value === null ||
    value === undefined ||
    value === false ||
    typeof value === "string" ||
    typeof value === "number"
  );
}

function scalarText(value: string | number | null | undefined | false): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/**
 * Creates an independently reactive JSX child slot.
 *
 * A slot owns stable boundaries from its first render. This lets parent
 * insertion and reconciliation retain its identity while the child switches
 * between text, arrays, components, and other structured output.
 */
export function createChildAccessorSlot(
  accessor: () => JSX.Element,
  resolve: ChildResolver,
  slotOwner?: Owner,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const owner = slotOwner ?? createOwner(getOwner(), { identity: false });
  const start = createTextNode();
  const end = createTextNode();

  let outputNodes: Node[] = [];
  let renderedNodes: Node[] = [];
  // A render may update before its parent inserts this range. Keep all
  // intermediate results until the latest queued commit reconciles it.
  let pendingNodes = new Set<Node>();
  let textNode: Text | undefined;
  let revision = 0;
  let disposed = false;
  let initialized = false;

  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  const ownNode = (node: Node): void => {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  };

  const commit = (nextNodes: Node[], currentRevision: number): void => {
    if (disposed || owner.disposed || currentRevision !== revision) return;

    const parent = getNodeParent(end);
    if (!parent || getNodeParent(start) !== parent) return;

    const nextSet = new Set(nextNodes);
    const previousNodes = new Set([...renderedNodes, ...pendingNodes]);

    for (const previousNode of previousNodes) {
      if (nextSet.has(previousNode) || getNodeParent(previousNode) !== parent) continue;
      removeManagedNode(previousNode, { scopeOwner: owner });
    }

    // Reconcile from the left edge of the slot, preserving nodes already in
    // their expected position and moving reused keyed nodes when necessary.
    let cursor: Node | null = getNodeNextSibling(start);

    for (const node of nextNodes) {
      if (node === cursor) {
        cursor = getNodeNextSibling(cursor);
        continue;
      }

      insertNodeBefore(parent, node, cursor && cursor !== end ? cursor : end);
    }

    // Nested renderers may add siblings that are not in the returned array.
    // Remove every leftover inside this slot, without touching adjacent slots.
    const leftovers: Node[] = [];
    while (cursor && cursor !== end) {
      leftovers.push(cursor);
      cursor = getNodeNextSibling(cursor);
    }

    for (const node of leftovers) {
      if (!nextSet.has(node) && getNodeParent(node) === parent) {
        removeManagedNode(node, { scopeOwner: owner });
      }
    }

    renderedNodes = nextNodes;
    pendingNodes = new Set(nextNodes);
    textNode =
      nextNodes.length === 1 && isTextNode(nextNodes[0])
        ? nextNodes[0]
        : undefined;
  };

  const scheduleCommit = (nextNodes: Node[]): void => {
    for (const node of nextNodes) pendingNodes.add(node);
    const currentRevision = ++revision;

    if (getNodeParent(start) && getNodeParent(start) === getNodeParent(end)) {
      commit(nextNodes, currentRevision);
    } else {
      queueMicrotask(() => commit(nextNodes, currentRevision));
    }
  };

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      const value = withDOMNamespace(namespace, () => runChildAccessor(accessor));

      if (isScalarChild(value) && initialized && textNode) {
        // Text-only updates reuse the same Text node. The stable range remains
        // visible to parents, so this is a local update rather than a rerender.
        setTextNode(textNode, scalarText(value));
        outputNodes = [textNode];
        return;
      }

      const nextNodes = resolve(value);
      for (const node of nextNodes) ownNode(node);

      outputNodes = nextNodes;
      initialized = true;
      textNode =
        isScalarChild(value) && isTextNode(nextNodes[0])
          ? nextNodes[0]
          : undefined;

      scheduleCommit(nextNodes);
    }),
  );

  getOwnerCleanups(owner).push(() => {
    disposed = true;
    revision++;

    const parent = getNodeParent(start);
    if (parent && getNodeParent(end) === parent) {
      const leftovers: Node[] = [];
      let current = getNodeNextSibling(start);

      while (current && current !== end) {
        leftovers.push(current);
        current = getNodeNextSibling(current);
      }

      for (const node of leftovers) {
        if (getNodeParent(node) === parent) {
          removeManagedNode(node, { scopeOwner: owner, disposeOwners: false });
        }
      }
    }

    if (getNodeParent(start)) {
      removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
    }
    if (getNodeParent(end)) {
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
    }
  });

  return [start, ...outputNodes, end];
}
