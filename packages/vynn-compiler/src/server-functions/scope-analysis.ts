import { visitorKeys } from "oxc-parser";
import { childrenOf, isFunctionNode, isNode } from "./ast.ts";
import type { AstNode, LexicalBinding, LexicalScope, ParentInfo, ScopeAnalysis } from "./types.ts";

function createLexicalScope(parent: LexicalScope | null, kind: LexicalScope["kind"]): LexicalScope {
  return { parent, kind, bindings: new Map() };
}

function declarePattern(pattern: AstNode | undefined, scope: LexicalScope): void {
  if (!pattern) return;

  if (pattern.type === "Identifier" && typeof pattern.name === "string") {
    scope.bindings.set(pattern.name, { name: pattern.name, scope });
    return;
  }

  if (pattern.type === "RestElement") {
    declarePattern(pattern.argument as AstNode | undefined, scope);
    return;
  }

  if (pattern.type === "AssignmentPattern") {
    declarePattern(pattern.left as AstNode | undefined, scope);
    return;
  }

  if (pattern.type === "TSParameterProperty") {
    declarePattern(pattern.parameter as AstNode | undefined, scope);
    return;
  }

  if (pattern.type === "ArrayPattern") {
    for (const element of (pattern.elements ?? []) as AstNode[]) {
      declarePattern(element, scope);
    }
    return;
  }

  if (pattern.type === "ObjectPattern") {
    for (const property of (pattern.properties ?? []) as AstNode[]) {
      if (property.type === "RestElement") {
        declarePattern(property.argument as AstNode | undefined, scope);
      } else if (property.type === "Property") {
        declarePattern(property.value as AstNode | undefined, scope);
      }
    }
  }
}

function nearestFunctionScope(scope: LexicalScope): LexicalScope {
  let current: LexicalScope | null = scope;
  while (current && current.kind !== "function" && current.kind !== "module") {
    current = current.parent;
  }
  return current ?? scope;
}

export function buildScopeAnalysis(program: AstNode): ScopeAnalysis {
  const moduleScope = createLexicalScope(null, "module");
  const scopeByNode = new WeakMap<object, LexicalScope>();
  const parentByNode = new WeakMap<object, ParentInfo>();

  const visit = (
    node: AstNode,
    parentScope: LexicalScope,
    parent: AstNode | null,
    parentKey: string,
    reuseBlockScope = false,
  ): void => {
    if (parent) parentByNode.set(node, { parent, key: parentKey });

    let scope = parentScope;

    if (isFunctionNode(node)) {
      if (node.type === "FunctionDeclaration") {
        declarePattern(node.id as AstNode | undefined, parentScope);
      }

      scope = createLexicalScope(parentScope, "function");

      if (node.type === "FunctionExpression") {
        declarePattern(node.id as AstNode | undefined, scope);
      }

      for (const param of (node.params ?? []) as AstNode[]) {
        declarePattern(param, scope);
      }
    } else if (
      node.type === "BlockStatement" ||
      node.type === "CatchClause" ||
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "SwitchStatement" ||
      node.type === "StaticBlock"
    ) {
      if (!reuseBlockScope) {
        scope = createLexicalScope(parentScope, "block");
      }

      if (node.type === "CatchClause") {
        declarePattern(node.param as AstNode | undefined, scope);
      }
    } else if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      if (node.type === "ClassDeclaration") {
        declarePattern(node.id as AstNode | undefined, parentScope);
      }

      scope = createLexicalScope(parentScope, "block");

      if (node.type === "ClassExpression") {
        declarePattern(node.id as AstNode | undefined, scope);
      }
    }

    scopeByNode.set(node, scope);

    if (node.type === "VariableDeclaration") {
      const declarationScope = node.kind === "var" ? nearestFunctionScope(scope) : scope;

      for (const declaration of (node.declarations ?? []) as AstNode[]) {
        declarePattern(declaration.id as AstNode | undefined, declarationScope);
      }
    } else if (
      node.type === "TSInterfaceDeclaration" ||
      node.type === "TSTypeAliasDeclaration" ||
      node.type === "TSEnumDeclaration" ||
      node.type === "TSModuleDeclaration" ||
      node.type === "TSDeclareFunction"
    ) {
      declarePattern(node.id as AstNode | undefined, scope);
    } else if (node.type === "ImportDeclaration") {
      for (const specifier of (node.specifiers ?? []) as AstNode[]) {
        declarePattern(specifier.local as AstNode | undefined, moduleScope);
      }
    }

    const keys = (visitorKeys as Record<string, string[]>)[node.type] ?? [];
    for (const key of keys) {
      const value = node[key];

      if (Array.isArray(value)) {
        for (const child of value) {
          if (isNode(child)) {
            visit(
              child,
              scope,
              node,
              key,
              isFunctionNode(node) && key === "body" && child.type === "BlockStatement",
            );
          }
        }
      } else if (isNode(value)) {
        visit(
          value,
          scope,
          node,
          key,
          isFunctionNode(node) && key === "body" && value.type === "BlockStatement",
        );
      }
    }
  };

  visit(program, moduleScope, null, "");

  // Build scopes first, then collect every declaration. Lexical shadowing must
  // not depend on whether a declaration appears before its references.
  const collectDeclarations = (node: AstNode): void => {
    const scope = scopeByNode.get(node) ?? moduleScope;

    if (node.type === "VariableDeclaration") {
      const declarationScope = node.kind === "var" ? nearestFunctionScope(scope) : scope;

      for (const declaration of (node.declarations ?? []) as AstNode[]) {
        declarePattern(declaration.id as AstNode | undefined, declarationScope);
      }
    } else if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      const parent = parentByNode.get(node)?.parent;
      declarePattern(
        node.id as AstNode | undefined,
        parent ? (scopeByNode.get(parent) ?? moduleScope) : moduleScope,
      );
    } else if (
      node.type === "TSInterfaceDeclaration" ||
      node.type === "TSTypeAliasDeclaration" ||
      node.type === "TSEnumDeclaration" ||
      node.type === "TSModuleDeclaration" ||
      node.type === "TSDeclareFunction"
    ) {
      declarePattern(node.id as AstNode | undefined, scope);
    } else if (node.type === "ImportDeclaration") {
      for (const specifier of (node.specifiers ?? []) as AstNode[]) {
        declarePattern(specifier.local as AstNode | undefined, moduleScope);
      }
    }

    childrenOf(node, collectDeclarations);
  };

  collectDeclarations(program);
  return { moduleScope, scopeByNode, parentByNode };
}

export function resolveLexicalBinding(
  scope: LexicalScope | undefined,
  name: string,
): LexicalBinding | undefined {
  let current: LexicalScope | null = scope ?? null;

  while (current) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
    current = current.parent;
  }

  return undefined;
}

export function isScopeInside(scope: LexicalScope, ancestor: LexicalScope): boolean {
  let current: LexicalScope | null = scope;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

export function isReferenceIdentifier(parent: AstNode | undefined, key: string | undefined): boolean {
  if (!parent || !key) return false;

  if (
    (parent.type === "VariableDeclarator" && key === "id") ||
    (isFunctionNode(parent) && (key === "id" || key === "params")) ||
    ((parent.type === "ClassDeclaration" || parent.type === "ClassExpression") && key === "id") ||
    (parent.type === "CatchClause" && key === "param") ||
    (parent.type === "ImportSpecifier" && (key === "imported" || key === "local")) ||
    (parent.type === "ImportDefaultSpecifier" && key === "local") ||
    (parent.type === "ImportNamespaceSpecifier" && key === "local") ||
    (parent.type === "ExportSpecifier" && key === "exported") ||
    (parent.type === "LabeledStatement" && key === "label") ||
    ((parent.type === "BreakStatement" || parent.type === "ContinueStatement") &&
      key === "label") ||
    (parent.type === "MetaProperty" && (key === "meta" || key === "property"))
  ) {
    return false;
  }

  if (
    (parent.type === "Property" ||
      parent.type === "MethodDefinition" ||
      parent.type === "PropertyDefinition" ||
      parent.type === "FieldDefinition") &&
    key === "key" &&
    !parent.computed
  ) {
    return false;
  }

  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) {
    return false;
  }

  // TypeScript wrapper nodes retain runtime expressions even though their
  // type children are erased from the generated JavaScript.
  if (
    parent.type === "TSAsExpression" ||
    parent.type === "TSSatisfiesExpression" ||
    parent.type === "TSTypeAssertion" ||
    parent.type === "TSNonNullExpression" ||
    parent.type === "TSInstantiationExpression"
  ) {
    return key === "expression";
  }

  if (parent.type.startsWith("TS")) {
    return false;
  }

  return true;
}
