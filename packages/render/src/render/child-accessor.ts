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

function isScalarChild(
  value: unknown,
): value is string | number | null | undefined | false {
  return (
    value === null ||
    value === undefined ||
    value === false ||
    typeof value === "string" ||
    typeof value === "number"
  );
}

function scalarText(
  value: string | number | null | undefined | false,
): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

/**
 * Creates an independent reactive slot for a JSX child accessor.
 *
 * Scalar children retain one Text node and do not need range markers. A
 * trailing boundary is allocated lazily only if the accessor produces
 * structured content, allowing that content to be reconciled independently
 * from adjacent siblings.
 */
export function createChildAccessorSlot(
  accessor: () => JSX.Element,
  resolve: ChildResolver,
  rangeOwner?: Owner,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const owner = rangeOwner ?? createOwner(getOwner(), { identity: false });
  const ownedNodes = new Set<Node>();

  let outputNodes: Node[] = [];
  let renderedNodes: Node[] = [];
  let textNode: Text | undefined;
  let end: Text | undefined;
  let revision = 0;
  let disposed = false;
  let initialized = false;

  const ownNode = (node: Node): void => {
    ownedNodes.add(node);
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  };

  const commit = (nextNodes: Node[], currentRevision: number): void => {
    if (disposed || owner.disposed || currentRevision !== revision || !end) return;

    let parent = getNodeParent(end);

    // When a scalar slot becomes structured after insertion, place its new
    // trailing boundary immediately after the retained text node first.
    if (!parent && textNode) {
      parent = getNodeParent(textNode);
      if (parent) insertNodeBefore(parent, end, getNodeNextSibling(textNode));
    }

    // Initial output is inserted by the caller. A queued commit runs after it
    // has placed the returned child nodes and trailing boundary.
    if (!parent) return;

    const nextSet = new Set(nextNodes);
    for (const previousNode of renderedNodes) {
      if (nextSet.has(previousNode) || getNodeParent(previousNode) !== parent) continue;
      removeManagedNode(previousNode, { scopeOwner: owner });
    }

    let reference: Node = end;
    for (let index = nextNodes.length - 1; index >= 0; index--) {
      const node = nextNodes[index]!;

      if (
        getNodeParent(node) === parent &&
        getNodeNextSibling(node) === reference
      ) {
        reference = node;
        continue;
      }

      insertNodeBefore(parent, node, reference);
      reference = node;
    }

    renderedNodes = nextNodes;
    textNode =
      nextNodes.length === 1 && isTextNode(nextNodes[0])
        ? nextNodes[0]
        : undefined;
  };

  const scheduleCommit = (nextNodes: Node[]): void => {
    const currentRevision = ++revision;

    // If this slot began as a scalar, its retained Text node already gives us
    // the insertion point. Attach the boundary there and commit synchronously.
    if (end && !getNodeParent(end) && textNode) {
      const parent = getNodeParent(textNode);
      if (parent) insertNodeBefore(parent, end, getNodeNextSibling(textNode));
    }

    if (end && getNodeParent(end)) {
      commit(nextNodes, currentRevision);
    } else {
      queueMicrotask(() => commit(nextNodes, currentRevision));
    }
  };

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      const value = withDOMNamespace(namespace, () => runChildAccessor(accessor));

      if (isScalarChild(value)) {
        const text = scalarText(value);

        if (!initialized) {
          // Resolve the initial primitive through the normal resolver so it
          // participates in the active hydration text-claiming session.
          const initialNodes = resolve(value);
          for (const node of initialNodes) ownNode(node);

          outputNodes = initialNodes;
          renderedNodes = initialNodes;
          textNode = isTextNode(initialNodes[0]) ? initialNodes[0] : undefined;
          initialized = true;
          return;
        }

        const nextText = textNode ?? createTextNode();
        setTextNode(nextText, text);
        ownNode(nextText);
        textNode = nextText;
        outputNodes = [nextText];

        // Keep scalar-only bindings as a single Text node. If this slot has
        // already rendered structured content, reconcile the text before end.
        if (end) scheduleCommit(outputNodes);
        else renderedNodes = outputNodes;
        initialized = true;
        return;
      }

      const nextNodes = resolve(value);
      for (const node of nextNodes) ownNode(node);

      if (!end) {
        end = createTextNode();
        ownNode(end);
      }

      outputNodes = nextNodes;
      initialized = true;
      scheduleCommit(nextNodes);
    }),
  );

  getOwnerCleanups(owner).push(() => {
    disposed = true;
    revision++;

    // Include pending as well as committed output because an accessor may
    // update again before its queued first insertion has been committed.
    const nodes = new Set<Node>([
      ...ownedNodes,
      ...renderedNodes,
      ...outputNodes,
    ]);

    for (const node of nodes) {
      if (node === end) continue;
      if (getNodeParent(node)) {
        removeManagedNode(node, { scopeOwner: owner });
      }
    }

    if (end && getNodeParent(end)) {
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
    }
  });

  return end ? [...outputNodes, end] : outputNodes;
}

/** Removes one managed node and any renderer Owners anchored below it. */
export function removeRenderedNode(
  parent: Node,
  node: Node,
  scopeOwner?: Owner,
): void {
  if (getNodeParent(node) !== parent) return;
  removeManagedNode(node, { scopeOwner });
}

/** Replaces one managed node while preserving its following sibling. */
export function replaceRenderedNode(
  parent: Node,
  previousNode: Node,
  nextNode: Node,
  scopeOwner?: Owner,
): void {
  if (previousNode === nextNode || getNodeParent(previousNode) !== parent) return;

  const nextSibling = getNodeNextSibling(previousNode);
  removeRenderedNode(parent, previousNode, scopeOwner);

  insertNodeBefore(
    parent,
    nextNode,
    nextSibling && getNodeParent(nextSibling) === parent ? nextSibling : null,
  );
}
