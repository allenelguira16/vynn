import type { Node } from "./ast.ts";

import {
  getNodeProperty,
  getVisitorKeys,
  identifier,
  inheritSourceLocation,
  isIdentifier,
  isNode,
  isNodeArray,
  isType,
  memberExpression,
  setNodeProperty,
} from "./ast.ts";

type Binding = { name: string; cellName?: string };
type Scope = { parent: Scope | null; functionScope: Scope; bindings: Map<string, Binding> };
type Declaration = { node: Node; binding: Binding };

const functionTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const scopeBoundaryTypes = new Set(["BlockStatement", "CatchClause", "ClassExpression", "ForStatement", "ForInStatement", "ForOfStatement", "SwitchStatement"]);
const typeWrapperTypes = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "TSInstantiationExpression"]);

function child(node: Node, key: string): Node | undefined {
  const value = getNodeProperty(node, key);
  return isNode(value) ? value : undefined;
}

function children(node: Node): Array<{ key: string; value: Node }> {
  const result: Array<{ key: string; value: Node }> = [];
  for (const key of getVisitorKeys(node)) {
    const value = getNodeProperty(node, key);
    if (isNode(value)) result.push({ key, value });
    else if (isNodeArray(value)) {
      for (const item of value) if (item) result.push({ key, value: item });
    }
  }
  return result;
}

function isStateCall(node: Node | undefined): boolean {
  if (!node || !isType(node, "CallExpression")) return false;
  const callee = child(node, "callee");
  return isIdentifier(callee) && callee.name === "$state";
}

function createScope(parent: Scope | null, isFunctionScope: boolean): Scope {
  const scope = { parent, functionScope: null as unknown as Scope, bindings: new Map<string, Binding>() };
  scope.functionScope = isFunctionScope ? scope : (parent?.functionScope ?? scope);
  return scope;
}

function resolveBinding(scope: Scope, name: string): Binding | undefined {
  let current: Scope | null = scope;
  while (current) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
    current = current.parent;
  }
  return undefined;
}

function patternIdentifiers(pattern: Node, visit: (node: Node) => void): void {
  if (isIdentifier(pattern)) {
    visit(pattern);
    return;
  }
  if (pattern.type === "RestElement" || pattern.type === "AssignmentPattern" || pattern.type === "TSParameterProperty") {
    const key = pattern.type === "AssignmentPattern" ? "left" : pattern.type === "TSParameterProperty" ? "parameter" : "argument";
    const nested = child(pattern, key);
    if (nested) patternIdentifiers(nested, visit);
    return;
  }
  if (pattern.type === "ArrayPattern") {
    const elements = getNodeProperty(pattern, "elements");
    if (isNodeArray(elements)) for (const element of elements) if (element) patternIdentifiers(element, visit);
    return;
  }
  if (pattern.type === "ObjectPattern") {
    const properties = getNodeProperty(pattern, "properties");
    if (!isNodeArray(properties)) return;
    for (const property of properties) {
      if (!property) continue;
      if (property.type === "RestElement") patternIdentifiers(property, visit);
      else if (property.type === "Property") {
        const value = child(property, "value");
        if (value) patternIdentifiers(value, visit);
      }
    }
  }
}

function replaceNode(target: Node, replacement: Node): void {
  const targetRecord = target as unknown as Record<string, unknown>;
  const replacementRecord = replacement as unknown as Record<string, unknown>;
  for (const key of Object.keys(targetRecord)) delete targetRecord[key];
  Object.assign(targetRecord, replacementRecord);
}

/**
 * Compiles lexical `let value = $state(...)` declarations into state-cell
 * bindings and rewrites their references to `cell.value`.
 *
 * The pass is module-local. Cross-module sharing uses an exported facade
 * (such as an object getter/setter), so importers do not need hidden knowledge
 * of another module's lexical bindings.
 */
export function transformReactiveState(program: Node, filename: string): boolean {
  const rootScope = createScope(null, true);
  const scopes = new WeakMap<object, Scope>();
  const declarations = new WeakSet<object>();
  const stateDeclarations: Declaration[] = [];
  const usedNames = new Set<string>();

  const collectNames = (node: Node): void => {
    if (isIdentifier(node)) usedNames.add(node.name);
    for (const entry of children(node)) collectNames(entry.value);
  };
  collectNames(program);

  const fail = (node: Node, message: string): never => {
    const location = node.loc?.start;
    const prefix = location ? `${filename}:${location.line}:${location.column + 1}` : filename;
    throw new Error(`[Vynn compiler] ${prefix}: ${message}`);
  };

  const uniqueCellName = (name: string): string => {
    const base = `_vynn_state_${name.replace(/[^A-Za-z0-9_$]/g, "_")}`;
    let candidate = base;
    let suffix = 1;
    while (usedNames.has(candidate)) candidate = `${base}_${suffix++}`;
    usedNames.add(candidate);
    return candidate;
  };

  const declare = (scope: Scope, node: Node, isState: boolean): void => {
    if (!isIdentifier(node)) return;
    const name = node.name;
    declarations.add(node);
    const previous = scope.bindings.get(name);
    if (previous) {
      if (previous.cellName || isState) fail(node, `Multiple declarations of compiler-managed state "${name}" are not supported.`);
      return;
    }
    const binding: Binding = { name, ...(isState ? { cellName: uniqueCellName(name) } : {}) };
    scope.bindings.set(name, binding);
    if (isState) stateDeclarations.push({ node, binding });
  };

  const bindPattern = (scope: Scope, pattern: Node, isState = false): void => {
    patternIdentifiers(pattern, node => declare(scope, node, isState));
  };

  const buildScopes = (node: Node, parentScope: Scope, parent: Node | null): void => {
    let scope = parentScope;
    if (functionTypes.has(node.type)) scope = createScope(parentScope, true);
    else if (scopeBoundaryTypes.has(node.type)) scope = createScope(parentScope, false);
    scopes.set(node, scope);

    if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      const id = child(node, "id");
      if (id) declare(parentScope, id, false);
    } else if (node.type === "FunctionExpression" || node.type === "ClassExpression") {
      const id = child(node, "id");
      if (id) declare(scope, id, false);
    } else if (node.type === "VariableDeclaration") {
      const kind = getNodeProperty(node, "kind");
      const declarationScope = kind === "var" ? scope.functionScope : scope;
      const declarators = getNodeProperty(node, "declarations");
      if (isNodeArray(declarators)) {
        for (const declarator of declarators) {
          if (!declarator) continue;
          const id = child(declarator, "id");
          const stateCall = isStateCall(child(declarator, "init"));
          if (stateCall && (!id || !isIdentifier(id))) fail(id ?? declarator, "$state() declarations currently require a simple identifier binding.");
          if (stateCall && parent?.type === "ExportNamedDeclaration") {
            fail(id ?? declarator, "Directly exporting compiler-managed state is not supported. Export a facade object or functions instead.");
          }
          if (id) bindPattern(declarationScope, id, stateCall);
        }
      }
    } else if (node.type === "ImportDeclaration" && getNodeProperty(node, "importKind") !== "type") {
      const specifiers = getNodeProperty(node, "specifiers");
      if (isNodeArray(specifiers)) {
        for (const specifier of specifiers) {
          if (!specifier || getNodeProperty(specifier, "importKind") === "type") continue;
          const local = child(specifier, "local");
          if (local) declare(scope, local, false);
        }
      }
    } else if (node.type === "CatchClause") {
      const param = child(node, "param");
      if (param) bindPattern(scope, param);
    }

    if (functionTypes.has(node.type)) {
      const params = getNodeProperty(node, "params");
      if (isNodeArray(params)) for (const param of params) if (param) bindPattern(scope, param);
    }

    for (const entry of children(node)) buildScopes(entry.value, scope, node);
  };

  buildScopes(program, rootScope, null);
  if (stateDeclarations.length === 0) return false;

  for (const declaration of stateDeclarations) {
    setNodeProperty(declaration.node, "name", declaration.binding.cellName);
  }

  const stateAccess = (binding: Binding, sourceNode: Node): Node =>
    inheritSourceLocation(
      memberExpression(identifier(binding.cellName as string), identifier("value")),
      sourceNode,
    );

  const isNonReferenceIdentifier = (node: Node, parent: Node | null, key: string | null): boolean => {
    if (declarations.has(node)) return true;
    if (!parent) return false;
    if (parent.type === "MemberExpression" && key === "property" && getNodeProperty(parent, "computed") !== true) return true;
    if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") &&
      key === "key" && getNodeProperty(parent, "computed") !== true) return true;
    if ((parent.type === "LabeledStatement" && key === "label") ||
      ((parent.type === "BreakStatement" || parent.type === "ContinueStatement") && key === "label") ||
      parent.type === "MetaProperty") return true;
    if ((parent.type === "ExportSpecifier" && key === "exported") ||
      parent.type === "ImportSpecifier" || parent.type === "ImportDefaultSpecifier" ||
      parent.type === "ImportNamespaceSpecifier") return true;
    return false;
  };

  const rewrite = (node: Node, parent: Node | null = null, key: string | null = null): void => {
    const scope = scopes.get(node) ?? rootScope;

    if (node.type === "TSTypeQuery") {
      const exprName = child(node, "exprName");
      if (exprName && isIdentifier(exprName)) {
        const binding = resolveBinding(scopes.get(exprName) ?? scope, exprName.name);
        if (binding?.cellName) fail(exprName, `Type queries using compiler-managed state "${exprName.name}" are not supported yet.`);
      }
      return;
    }
    if (node.type.startsWith("TS") && !typeWrapperTypes.has(node.type)) {
      const validateTypeReferences = (typeNode: Node): void => {
        if (typeNode.type === "TSTypeQuery") {
          const exprName = child(typeNode, "exprName");
          if (exprName && isIdentifier(exprName)) {
            const binding = resolveBinding(scopes.get(exprName) ?? scope, exprName.name);
            if (binding?.cellName) {
              fail(
                exprName,
                `Type queries using compiler-managed state "${exprName.name}" are not supported yet.`,
              );
            }
          }
        }

        for (const entry of children(typeNode)) validateTypeReferences(entry.value);
      };

      validateTypeReferences(node);
      return;
    }

    if (node.type === "Property" && getNodeProperty(node, "shorthand") === true) {
      const value = child(node, "value");
      if (value && isIdentifier(value)) {
        const binding = resolveBinding(scopes.get(value) ?? scope, value.name);
        if (binding?.cellName) {
          setNodeProperty(node, "value", stateAccess(binding, value));
          setNodeProperty(node, "shorthand", false);
          return;
        }
      }
    }

    if (isIdentifier(node) && !isNonReferenceIdentifier(node, parent, key)) {
      const binding = resolveBinding(scope, node.name);
      if (binding?.cellName) {
        if (parent?.type === "ExportSpecifier" && key === "local") {
          fail(node, `Exporting compiler-managed state "${node.name}" directly is not supported. Export a facade object or functions instead.`);
        }
        if (parent?.type === "ExportDefaultDeclaration") {
          fail(node, `Exporting compiler-managed state "${node.name}" as the default export is not supported.`);
        }
        replaceNode(node, stateAccess(binding, node));
        return;
      }
    }

    for (const entry of children(node)) {
      if (typeWrapperTypes.has(node.type) && entry.key !== "expression") continue;
      rewrite(entry.value, node, entry.key);
    }
  };

  rewrite(program);
  return true;
}
