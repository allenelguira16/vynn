import type { Node, NodeOfType } from "../ast.ts";
import {
  forEachChild,
  identifier,
  importDeclaration,
  importSpecifier,
  isCallExpression,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isLiteralString,
  isNode,
  isType,
  setNodeProperty,
  voidZero,
} from "../ast.ts";
import { NameAllocator } from "./name-allocator.ts";

const STATE_MODULE = "vynn";
const LIGHTWEIGHT_STATE_MODULE = "vynn/internal/state";
const LIGHTWEIGHT_STATE_EXPORT = "createStateValue";

function addPatternBindings(pattern: Node | null | undefined, names: Set<string>): void {
  if (!pattern) return;

  if (isIdentifier(pattern)) {
    names.add(pattern.name);
    return;
  }

  if (
    isType(pattern, "RestElement") ||
    isType(pattern, "AssignmentPattern") ||
    isType(pattern, "TSParameterProperty")
  ) {
    addPatternBindings(
      isType(pattern, "RestElement")
        ? pattern.argument
        : isType(pattern, "AssignmentPattern")
          ? pattern.left
          : pattern.parameter,
      names,
    );
    return;
  }

  if (isType(pattern, "ArrayPattern")) {
    for (const element of pattern.elements) {
      if (element) addPatternBindings(element, names);
    }
    return;
  }

  if (isType(pattern, "ObjectPattern")) {
    for (const property of pattern.properties) {
      if (isType(property, "RestElement")) {
        addPatternBindings(property.argument, names);
      } else if (isType(property, "Property")) {
        addPatternBindings(property.value, names);
      }
    }
  }
}

function collectModuleBindings(program: NodeOfType<"Program">): Set<string> {
  const names = new Set<string>();

  const visit = (node: Node): void => {
    if (isType(node, "VariableDeclarator")) {
      addPatternBindings(node.id, names);
    } else if (
      isType(node, "FunctionDeclaration") ||
      isType(node, "FunctionExpression") ||
      isType(node, "ArrowFunctionExpression")
    ) {
      if (node.id) addPatternBindings(node.id, names);
      for (const parameter of node.params) addPatternBindings(parameter, names);
    } else if (isType(node, "ClassDeclaration") || isType(node, "ClassExpression")) {
      if (node.id) addPatternBindings(node.id, names);
    } else if (isType(node, "CatchClause")) {
      addPatternBindings(node.param, names);
    } else if (
      isType(node, "TSEnumDeclaration") ||
      isType(node, "TSModuleDeclaration") ||
      isType(node, "TSImportEqualsDeclaration")
    ) {
      addPatternBindings(node.id, names);
    } else if (isImportDeclaration(node)) {
      // Imports establish the bindings being specialized; they are not local
      // declarations that shadow those bindings.
      return;
    }

    forEachChild(node, visit);
  };

  visit(program);
  return names;
}

function importedName(specifier: NodeOfType<"ImportSpecifier">): string | undefined {
  if (isIdentifier(specifier.imported)) return specifier.imported.name;
  if (isLiteralString(specifier.imported)) return specifier.imported.value;
  return undefined;
}

/** True only when evaluation cannot produce a function value. */
function isDefinitelyNonFunction(expression: Node): boolean {
  if (
    isType(expression, "TSAsExpression") ||
    isType(expression, "TSSatisfiesExpression") ||
    isType(expression, "TSNonNullExpression") ||
    isType(expression, "TSTypeAssertion")
  ) {
    return isDefinitelyNonFunction(expression.expression);
  }

  if (
    isType(expression, "Literal") ||
    isType(expression, "ArrayExpression") ||
    isType(expression, "ObjectExpression") ||
    isType(expression, "TemplateLiteral") ||
    isType(expression, "UnaryExpression") ||
    isType(expression, "BinaryExpression") ||
    isType(expression, "UpdateExpression")
  ) {
    return true;
  }

  if (isType(expression, "ConditionalExpression")) {
    return isDefinitelyNonFunction(expression.consequent) &&
      isDefinitelyNonFunction(expression.alternate);
  }

  if (isType(expression, "LogicalExpression")) {
    return isDefinitelyNonFunction(expression.left) &&
      isDefinitelyNonFunction(expression.right);
  }

  if (isType(expression, "SequenceExpression")) {
    const last = expression.expressions.at(-1);
    return !!last && isDefinitelyNonFunction(last);
  }

  if (isType(expression, "AssignmentExpression")) {
    return isDefinitelyNonFunction(expression.right);
  }

  return false;
}

/**
 * Rewrites provably synchronous $state(value) calls to a small runtime entry.
 *
 * Calls with function or otherwise unknown initializers retain the full $state
 * implementation, preserving async resources, generators, cancellation and
 * hydration semantics.
 */
export class StateValueLowerer {
  private readonly stateImports = new Set<string>();
  private readonly shadowedBindings: Set<string>;
  private helperIdentifier: NodeOfType<"Identifier"> | undefined;
  private changed = false;

  constructor(private readonly program: NodeOfType<"Program">) {
    this.shadowedBindings = collectModuleBindings(program);
    this.collectStateImports();
  }

  transform(): boolean {
    if (this.stateImports.size === 0) return false;

    if (![...this.stateImports].some(name => !this.shadowedBindings.has(name))) {
      return false;
    }

    this.visit(this.program);

    if (!this.changed || !this.helperIdentifier) return false;

    const helperImport = importDeclaration(
      [importSpecifier(this.helperIdentifier, identifier(LIGHTWEIGHT_STATE_EXPORT))],
      LIGHTWEIGHT_STATE_MODULE,
    );
    const body = this.program.body;
    let insertionIndex = 0;

    // Preserve the directive prologue before inserting the new static import.
    while (insertionIndex < body.length) {
      const statement = body[insertionIndex];
      if (
        !isType(statement, "ExpressionStatement") ||
        !isType(statement.expression, "Literal") ||
        typeof statement.expression.value !== "string"
      ) {
        break;
      }
      insertionIndex++;
    }

    setNodeProperty(this.program, "body", [
      ...body.slice(0, insertionIndex),
      helperImport,
      ...body.slice(insertionIndex),
    ]);

    return true;
  }

  private collectStateImports(): void {
    for (const statement of this.program.body) {
      if (
        !isImportDeclaration(statement) ||
        statement.source?.value !== STATE_MODULE ||
        statement.importKind === "type"
      ) {
        continue;
      }

      for (const specifier of statement.specifiers ?? []) {
        if (
          !isImportSpecifier(specifier) ||
          specifier.importKind === "type" ||
          importedName(specifier) !== "$state"
        ) {
          continue;
        }

        if (isIdentifier(specifier.local)) {
          this.stateImports.add(specifier.local.name);
        }
      }
    }
  }

  private getHelperIdentifier(): NodeOfType<"Identifier"> {
    this.helperIdentifier ??= new NameAllocator(this.program)
      .generateUidIdentifier("stateValue", "_$");
    return this.helperIdentifier;
  }

  private visit(node: Node): void {
    if (
      isCallExpression(node) &&
      !node.optional &&
      isIdentifier(node.callee) &&
      this.stateImports.has(node.callee.name) &&
      !this.shadowedBindings.has(node.callee.name) &&
      node.arguments.length <= 1
    ) {
      const argument = node.arguments[0];

      if (!argument || (isNode(argument) && isDefinitelyNonFunction(argument))) {
        setNodeProperty(node, "callee", this.getHelperIdentifier());

        if (!argument) {
          node.arguments.push(voidZero());
        }

        this.changed = true;
      }
    }

    forEachChild(node, child => this.visit(child));
  }
}
