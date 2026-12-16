import { disposeOwner, type Owner } from "@vynn/reactivity";
import { getRenderHost, type RenderNode } from "./host";

const rangeEndByStart = new WeakMap<RenderNode, RenderNode>();
const rangeOwnerByStart = new WeakMap<RenderNode, Owner>();
const nodeOwnerByNode = new WeakMap<RenderNode, Owner>();

export function registerRenderRange(
  start: RenderNode,
  end: RenderNode,
  owner: Owner,
): void {
  rangeEndByStart.set(start, end);
  rangeOwnerByStart.set(start, owner);
}

export function getRenderRangeEnd(start: RenderNode): RenderNode | undefined {
  return rangeEndByStart.get(start);
}

export function getRenderRangeOwner(start: RenderNode): Owner | undefined {
  return rangeOwnerByStart.get(start);
}

export function registerRenderNodeOwner(node: RenderNode, owner: Owner): void {
  nodeOwnerByNode.set(node, owner);
}

/** Remove an inclusive range without disposing its Owner. */
export function removeRenderRange(
  start: RenderNode,
  end: RenderNode,
): void {
  const host = getRenderHost();
  const parent = host.nodes.parent(start);

  if (!parent || host.nodes.parent(end) !== parent) {
    if (host.nodes.parent(start)) host.nodes.remove(start);
    if (host.nodes.parent(end)) host.nodes.remove(end);
    rangeEndByStart.delete(start);
    rangeOwnerByStart.delete(start);
    return;
  }

  const nodes: RenderNode[] = [];
  let current: RenderNode | null = start;
  while (current) {
    nodes.push(current);
    if (current === end) break;
    current = host.nodes.nextSibling(current);
  }

  if (nodes[nodes.length - 1] !== end) {
    host.nodes.remove(start);
    rangeEndByStart.delete(start);
    rangeOwnerByStart.delete(start);
    return;
  }

  for (const node of nodes) {
    if (host.nodes.parent(node) === parent) host.nodes.remove(node);
  }

  rangeEndByStart.delete(start);
  rangeOwnerByStart.delete(start);
}

/**
 * Remove a node and its complete managed range when the node is a range start.
 * The containing Owner is preserved; nested range Owners are disposed first.
 */
export function removeRenderedNode(
  parent: RenderNode,
  node: RenderNode,
  keepOwner?: Owner,
): void {
  const host = getRenderHost();
  if (host.nodes.parent(node) !== parent) return;

  const end = rangeEndByStart.get(node);
  if (!end || host.nodes.parent(end) !== parent) {
    const owner = nodeOwnerByNode.get(node);
    try {
      if (owner && owner !== keepOwner && !owner.disposed && !owner.disposing) {
        disposeOwner(owner);
      }
    } finally {
      if (host.nodes.parent(node) === parent) host.nodes.remove(node);
      nodeOwnerByNode.delete(node);
    }
    return;
  }

  const nodes: RenderNode[] = [];
  let current: RenderNode | null = node;
  while (current) {
    nodes.push(current);
    if (current === end) break;
    current = host.nodes.nextSibling(current);
  }

  if (nodes[nodes.length - 1] !== end) {
    host.nodes.remove(node);
    rangeEndByStart.delete(node);
    rangeOwnerByStart.delete(node);
    return;
  }

  const owner = rangeOwnerByStart.get(node);
  try {
    if (owner && owner !== keepOwner && !owner.disposed && !owner.disposing) {
      disposeOwner(owner);
    }
  } finally {
    for (const rangeNode of nodes) {
      if (host.nodes.parent(rangeNode) === parent) host.nodes.remove(rangeNode);
    }
    rangeEndByStart.delete(node);
    rangeOwnerByStart.delete(node);
  }
}

/**
 * Stop and remove the contents of a range, disposing nested range Owners but
 * preserving the Owner that controls this range.
 */
export function disposeRenderRange(
  start: RenderNode,
  end: RenderNode,
  keepOwner?: Owner,
): void {
  const host = getRenderHost();
  const parent = host.nodes.parent(start);

  if (!parent || host.nodes.parent(end) !== parent) {
    removeRenderRange(start, end);
    return;
  }

  let current = host.nodes.nextSibling(start);
  while (current && current !== end) {
    const nestedEnd = rangeEndByStart.get(current);
    const next = nestedEnd && host.nodes.parent(nestedEnd) === parent
      ? host.nodes.nextSibling(nestedEnd)
      : host.nodes.nextSibling(current);

    removeRenderedNode(parent, current, keepOwner);
    current = next;
  }

  if (host.nodes.parent(start) === parent) host.nodes.remove(start);
  if (host.nodes.parent(end) === parent) host.nodes.remove(end);
  rangeEndByStart.delete(start);
  rangeOwnerByStart.delete(start);
}
