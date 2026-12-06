import { childrenOf, getUseServerDirective, isFunctionNode } from "./ast.ts";
import { getModuleKey, stableDigest } from "./module-id.ts";
import type { AstNode, MarkedFunction } from "./types.ts";

export function collectMarkedFunctions(
  program: AstNode,
  root: string,
  moduleId: string,
): MarkedFunction[] {
  const found: Array<{ fn: AstNode; directive: AstNode; parent: AstNode | null }> = [];
  const parents = new WeakMap<object, AstNode>();

  const walk = (node: AstNode, parent: AstNode | null): void => {
    if (parent) parents.set(node, parent);
    if (isFunctionNode(node)) {
      const directive = getUseServerDirective(node);
      if (directive) found.push({ fn: node, directive, parent });
    }
    childrenOf(node, (child) => walk(child, node));
  };

  walk(program, null);
  const moduleKey = getModuleKey(root, moduleId);

  return found.map((item, ordinal) => {
    if (item.fn.generator) {
      throw new Error(`[Vynn use server] Generator functions are not supported (${moduleKey}).`);
    }

    const digest = stableDigest(`${moduleKey}#${ordinal}`);
    return {
      ...item,
      ordinal,
      id: `vynn_${digest}`,
      exportName: `__vynn_server_fn_${digest}`,
      parent: parents.get(item.fn) ?? item.parent,
    };
  });
}

export function containsNestedMarkedBoundary(marked: MarkedFunction[], program: AstNode): boolean {
  const markedNodes = new Set(marked.map((item) => item.fn));
  const parentMap = new WeakMap<object, AstNode>();

  const walk = (node: AstNode): void => {
    childrenOf(node, (child) => {
      parentMap.set(child, node);
      walk(child);
    });
  };

  walk(program);
  for (const item of marked) {
    let ancestor = parentMap.get(item.fn);
    while (ancestor) {
      if (markedNodes.has(ancestor)) return true;
      ancestor = parentMap.get(ancestor);
    }
  }

  return false;
}
