import { childAt } from "./nodes.js";

/** Resolves a compiler-emitted child path without a per-instance lookup map. */
export function nodeAt(root: Node, path: readonly number[]): Node {
  let node = root;
  for (let index = 0; index < path.length; index++) {
    node = childAt(node, path[index]!);
  }
  return node;
}
