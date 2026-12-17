import type { Node, NodeOfType } from "../ast.ts";
import { forEachChild, identifier, isIdentifier } from "../ast.ts";

export type IdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

/**
 * Tracks source identifiers and generates collision-free compiler names.
 * Each element allocator has a local element counter and shares the module
 * used-name set.
 */
export class NameAllocator {
  readonly usedNames = new Set<string>();

  constructor(program: Node) {
    this.collectUsedNames(program);
  }

  generateUidIdentifier(hint: string, prefix = "_"): NodeOfType<"Identifier"> {
    const cleanHint = hint.replace(/^\$+/, "").replace(/[^A-Za-z0-9_$]/g, "") || "ref";
    const base = `${prefix}${cleanHint}`;
    let name = base;
    let suffix = 1;
    while (this.usedNames.has(name)) name = `${base}${suffix++}`;
    this.usedNames.add(name);
    return identifier(name);
  }

  createIdentifierAllocator(): IdentifierAllocator {
    let elementIndex = 0;
    return {
      nextElement: () => {
        let name: string;
        do {
          name = `el${++elementIndex}`;
        } while (this.usedNames.has(name));
        this.usedNames.add(name);
        return identifier(name);
      },
    };
  }

  private collectUsedNames(node: Node): void {
    if (isIdentifier(node)) this.usedNames.add(node.name);
    forEachChild(node, (child) => this.collectUsedNames(child));
  }
}
