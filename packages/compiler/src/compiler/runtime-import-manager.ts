import type { Node, NodeOfType } from "../ast.ts";
import {
  cloneNode,
  identifier,
  importDeclaration,
  importSpecifier,
  isIdentifier,
  isCallExpression,
  isImportDeclaration,
  isImportSpecifier,
  isLiteralString,
  setNodeProperty,
} from "../ast.ts";

export type RuntimeHelperName =
  | "$region"
  | "$nodes"
  | "$scope"
  | "$text"
  | "$template"
  | "$staticTemplate"
  | "$child"
  | "$sibling"
  | "$templateTarget"
  | "$finishTemplate"
  | "$cmpnt"
  | "$insert"
  | "$attr"
  | "$on"
  | "$spread"
  | "$for"
  | "$forItemProps"
  | "$if"
  | "$cache";

const runtimeImportSource = "@vynn/render";

export class RuntimeImportManager {
  private readonly runtimeHelpers = new Map<RuntimeHelperName, NodeOfType<"Identifier">>();

  constructor(
    private readonly program: NodeOfType<"Program">,
    private readonly generateUidIdentifier: (hint: string, prefix?: string) => NodeOfType<"Identifier">,
  ) {}

  private findExistingRuntimeImport(name: RuntimeHelperName): NodeOfType<"Identifier"> | null {
    for (const statement of this.program.body) {
      if (!isImportDeclaration(statement) || statement.source?.value !== runtimeImportSource) continue;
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

  getExistingRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier"> | null {
    const cached = this.runtimeHelpers.get(name);
    if (cached) return cached;

    const imported = this.findExistingRuntimeImport(name);
    if (imported) {
      this.runtimeHelpers.set(name, imported);
      return imported;
    }

    return null;
  }

  getRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier"> {
    const existing = this.runtimeHelpers.get(name);
    if (existing) return existing;

    const imported = this.findExistingRuntimeImport(name);
    if (imported) {
      this.runtimeHelpers.set(name, imported);
      return imported;
    }

    const local = this.generateUidIdentifier(name, "_$");
    this.runtimeHelpers.set(name, local);
    return local;
  }

  isRuntimeHelperCall(expression: Node, name: RuntimeHelperName): boolean {
    const helper = this.getExistingRuntimeHelper(name);
    return (
      !!helper &&
      isCallExpression(expression) &&
      isIdentifier(expression.callee) &&
      expression.callee.name === helper.name
    );
  }

  isForExpression(expression: Node): boolean {
    return this.isRuntimeHelperCall(expression, "$for");
  }

  isIfExpression(expression: Node): boolean {
    return this.isRuntimeHelperCall(expression, "$if");
  }

  isNodesExpression(expression: Node): boolean {
    // $nodes remains recognized for hand-written legacy code, while newly
    // compiled regions use the dedicated $region runtime helper.
    return (
      this.isRuntimeHelperCall(expression, "$region") ||
      this.isRuntimeHelperCall(expression, "$nodes")
    );
  }

  injectRuntimeImports(): void {
    if (this.runtimeHelpers.size === 0) return;

    let existingImport: NodeOfType<"ImportDeclaration"> | undefined;
    for (const statement of this.program.body) {
      if (isImportDeclaration(statement) && statement.source?.value === runtimeImportSource) {
        existingImport = statement;
        break;
      }
    }

    if (existingImport) {
      for (const [name, local] of this.runtimeHelpers) {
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

    const specifiers = [...this.runtimeHelpers].map(([name, local]) =>
      importSpecifier(cloneNode(local), identifier(name)),
    );
    setNodeProperty(this.program, "body", [
      importDeclaration(specifiers, runtimeImportSource),
      ...this.program.body,
    ]);
  }
}
