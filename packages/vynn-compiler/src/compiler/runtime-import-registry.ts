import type { Node, NodeOfType } from "../ast.ts";
import {
  cloneNode,
  identifier,
  importDeclaration,
  importSpecifier,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isLiteralString,
  setNodeProperty,
} from "../ast.ts";

export type RuntimeHelperName =
  | "$nodes"
  | "$scope"
  | "$text"
  | "$template"
  | "$child"
  | "$sibling"
  | "$finishTemplate"
  | "$cmpnt"
  | "$insert"
  | "$attr"
  | "$on"
  | "$spread"
  | "$for"
  | "$if"
  | "$cache"
  | "$registerHead"
  | "$registerHeadGroup";

export type RuntimeImportRegistryOptions = {
  program: NodeOfType<"Program">;
  generateUidIdentifier(hint: string, prefix: string): NodeOfType<"Identifier">;
};

/**
 * Tracks compiler runtime helpers and merges their imports into the user's
 * existing vynn/render import where possible.
 */
export class RuntimeImportRegistry {
  private readonly helpers = new Map<RuntimeHelperName, NodeOfType<"Identifier">>();

  constructor(private readonly options: RuntimeImportRegistryOptions) {}

  getRegisteredRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier"> | undefined {
    return this.helpers.get(name);
  }

  getRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier"> {
    const existing = this.helpers.get(name);
    if (existing) return existing;

    const imported = this.findExistingRuntimeImport(name);
    if (imported) {
      this.helpers.set(name, imported);
      return imported;
    }

    const local = this.options.generateUidIdentifier(name, "_$");
    this.helpers.set(name, local);
    return local;
  }

  injectImports(): void {
    if (this.helpers.size === 0) return;

    let existingImport: NodeOfType<"ImportDeclaration"> | undefined;
    for (const statement of this.options.program.body) {
      if (isImportDeclaration(statement) && statement.source?.value === "vynn/render") {
        existingImport = statement;
        break;
      }
    }

    if (existingImport) {
      for (const [name, local] of this.helpers) {
        const alreadyImported = (existingImport.specifiers ?? []).some((specifier: Node) => {
          if (!isImportSpecifier(specifier)) return false;
          const importedName = isIdentifier(specifier.imported)
            ? specifier.imported.name
            : isLiteralString(specifier.imported)
              ? specifier.imported.value
              : null;
          return importedName === name && specifier.local?.name === local.name;
        });
        if (!alreadyImported) {
          existingImport.specifiers.push(importSpecifier(cloneNode(local), identifier(name)));
        }
      }
      return;
    }

    const specifiers = [...this.helpers].map(([name, local]) =>
      importSpecifier(cloneNode(local), identifier(name)),
    );
    setNodeProperty(this.options.program, "body", [
      importDeclaration(specifiers, "vynn/render"),
      ...this.options.program.body,
    ]);
  }

  private findExistingRuntimeImport(name: RuntimeHelperName): NodeOfType<"Identifier"> | null {
    for (const statement of this.options.program.body) {
      if (!isImportDeclaration(statement) || statement.source?.value !== "vynn/render") {
        continue;
      }
      for (const specifier of statement.specifiers ?? []) {
        if (!isImportSpecifier(specifier)) continue;
        const importedName = isIdentifier(specifier.imported)
          ? specifier.imported.name
          : isLiteralString(specifier.imported)
            ? specifier.imported.value
            : null;
        if (importedName === name) return specifier.local;
      }
    }
    return null;
  }
}
