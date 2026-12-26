import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  cloneNode,
  forEachChild,
  generatedNode,
  getNodeProperty,
  identifier,
  isAssignmentPattern,
  isBlockStatement,
  isCallExpression,
  isComponentName,
  isFunctionDeclaration,
  isFunctionLike,
  isIdentifier,
  isExpressionStatement,
  isImportDeclaration,
  isImportSpecifier,
  isJSXElement,
  isJSXExpressionContainer,
  isJSXFragment,
  isLiteralString,
  isMemberExpression,
  isNode,
  isSpreadElement,
  isType,
  isVariableDeclaration,
  memberExpression,
  setNodeProperty,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";

export type NamedMapCallbackLowererOptions = {
  program: NodeOfType<"Program">;
  useFor: boolean;
  jsxKeyAttributes: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  namedMapCallbacks: WeakMap<object, Node>;
  namedMapCallbackKeys: WeakMap<object, Node>;
  namedMapCallbackSources: WeakMap<object, Node>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  throwLocatedError(node: Node | null | undefined, message: string): never;
  collectBindingNames(node: Node | null | undefined): Set<string>;
  containsJSXInReturns(node: Node | null | undefined): boolean;
  containsJSX(node: Node | null | undefined): boolean;
  isSupportedForItemParameter(parameter: Node | null | undefined): boolean;
  getMapCallbackKey(callback: Node): { expression: ExpressionNode; attribute: Node } | null;
  createMapKeySelector(callback: Node, expression: ExpressionNode): Node;
};

/**
 * Resolves JSX-producing named `.map()` callbacks before module lowering
 * mutates declarations. Local callbacks receive specialized siblings beside
 * their declarations; exported callbacks expose render and key-selector
 * companions for importing modules.
 */
export class NamedMapCallbackLowerer {
  constructor(private readonly options: NamedMapCallbackLowererOptions) {}

  prepare(): void {
    type ImportedBinding = {
      source: string;
      importedName: string | null;
      namespace: boolean;
      statement: NodeOfType<"ImportDeclaration">;
      specifier: NodeOfType<
        "ImportSpecifier" | "ImportDefaultSpecifier" | "ImportNamespaceSpecifier"
      >;
      typeOnly: boolean;
      companionLocal?: Node;
      companionKeyLocal?: Node;
      companionNamespaceLocal?: Node;
    };

    type CallbackBinding = {
      name: string;
      callback: NodeOfType<
        "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression"
      > | null;
      statement: Node | null;
      statementList: Node[] | null;
      declarationKind?: string;
      variantName?: string;
      exportNames: string[];
      imported?: ImportedBinding;
    };

    type Scope = {
      parent: Scope | null;
      bindings: Map<string, CallbackBinding>;
      functionScope: Scope;
    };

    const insertions = new Map<Node[], Map<Node, Node[]>>();
    const exportCandidates = new Set<CallbackBinding>();
    const extraImports: Node[] = [];
    const namespaceImports = new Map<string, Node>();

    const createScope = (parent: Scope | null, isFunctionScope = false): Scope => {
      const scope = {
        parent,
        bindings: new Map<string, CallbackBinding>(),
        functionScope: null as unknown as Scope,
      };
      scope.functionScope = isFunctionScope ? scope : (parent?.functionScope ?? scope);
      return scope;
    };

    const bind = (
      scope: Scope,
      name: string,
      callback: NodeOfType<
        "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression"
      > | null = null,
      statement: Node | null = null,
      statementList: Node[] | null = null,
      declarationKind?: string,
      exportNames: string[] = [],
      imported?: ImportedBinding,
    ): CallbackBinding => {
      const binding: CallbackBinding = {
        name,
        callback,
        statement,
        statementList,
        declarationKind,
        exportNames,
        imported,
      };
      scope.bindings.set(name, binding);
      if (binding.callback && binding.exportNames.length > 0) {
        exportCandidates.add(binding);
      }
      return binding;
    };

    const bindPattern = (
      scope: Scope,
      pattern: Node,
      callback: NodeOfType<
        "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression"
      > | null,
      statement: Node | null,
      statementList: Node[] | null,
      declarationKind?: string,
      exportNames: string[] = [],
      imported?: ImportedBinding,
    ): void => {
      const names = this.options.collectBindingNames(pattern);
      for (const name of names) {
        const simple = isIdentifier(pattern) && pattern.name === name;
        bind(
          scope,
          name,
          simple ? callback : null,
          statement,
          statementList,
          declarationKind,
          simple ? exportNames : [],
          imported,
        );
      }
    };

    const getName = (node: Node | null | undefined): string | null => {
      if (isIdentifier(node)) return node.name;
      if (isLiteralString(node)) return node.value;
      return null;
    };

    const isValueExport = (statement: Node): boolean =>
      getNodeProperty(statement, "exportKind") !== "type";

    const collectStatements = (statements: Node[], scope: Scope): void => {
      // First collect declarations so local export aliases can point forward.
      for (const statement of statements) {
        const isExportNamed =
          isType(statement, "ExportNamedDeclaration") && isValueExport(statement);
        const isExportDefault = isType(statement, "ExportDefaultDeclaration");
        const declaration =
          (isExportNamed || isExportDefault) && isNode(statement.declaration)
            ? statement.declaration
            : statement;

        if (isFunctionDeclaration(declaration)) {
          const localName = declaration.id?.name ?? "default";
          const exportNames = isExportDefault
            ? ["default"]
            : isExportNamed && declaration.id
              ? [declaration.id.name]
              : [];
          bind(scope, localName, declaration, statement, statements, "function", exportNames);
          continue;
        }

        if (isVariableDeclaration(declaration)) {
          for (const item of declaration.declarations) {
            const init = item.init;
            const callback =
              isIdentifier(item.id) && isFunctionLike(init) && declaration.kind !== "var"
                ? init
                : null;
            const isFunctionValue = callback !== null;
            const isDirectExport = isExportNamed && !statement.source;
            const exportNames =
              isDirectExport && isIdentifier(item.id) && isFunctionValue ? [item.id.name] : [];
            const target = declaration.kind === "var" ? scope.functionScope : scope;
            bindPattern(
              target,
              item.id,
              callback,
              statement,
              statements,
              declaration.kind,
              exportNames,
            );
          }
          continue;
        }

        if (isImportDeclaration(statement)) {
          for (const specifier of statement.specifiers ?? []) {
            if (!specifier.local || !isIdentifier(specifier.local)) continue;

            const isNamespace = isType(specifier, "ImportNamespaceSpecifier");
            const isDefault = isType(specifier, "ImportDefaultSpecifier");
            const isNamed = isImportSpecifier(specifier);
            const importedName = isNamespace
              ? null
              : isDefault
                ? "default"
                : isNamed
                  ? getName(specifier.imported)
                  : null;
            const typeOnly =
              statement.importKind === "type" ||
              getNodeProperty(specifier, "importKind") === "type" ||
              (!importedName && !isNamespace);

            const imported: ImportedBinding = {
              source: statement.source?.value ?? "",
              importedName,
              namespace: isNamespace,
              statement,
              specifier,
              typeOnly,
            };

            bind(scope, specifier.local.name, null, statement, statements, "import", [], imported);
          }
          continue;
        }

        if (
          isType(declaration, "ClassDeclaration") &&
          declaration.id &&
          isIdentifier(declaration.id)
        ) {
          bind(scope, declaration.id.name);
        }
      }

      // Handle export aliases declared separately from their local bindings.
      for (const statement of statements) {
        if (
          isType(statement, "ExportNamedDeclaration") &&
          !statement.declaration &&
          !statement.source &&
          isValueExport(statement)
        ) {
          for (const specifier of statement.specifiers ?? []) {
            if (!isType(specifier, "ExportSpecifier")) continue;
            const localName = getName(specifier.local);
            const exportedName = getName(specifier.exported);
            if (!localName || !exportedName) continue;
            const binding = scope.bindings.get(localName);
            if (!binding?.callback) continue;
            if (!binding.exportNames.includes(exportedName)) {
              binding.exportNames.push(exportedName);
            }
            exportCandidates.add(binding);
          }
          continue;
        }

        // export default localCallback
        if (isType(statement, "ExportDefaultDeclaration") && isIdentifier(statement.declaration)) {
          const binding = scope.bindings.get(statement.declaration.name);
          if (binding?.callback && !binding.exportNames.includes("default")) {
            binding.exportNames.push("default");
            exportCandidates.add(binding);
          }
        }
      }
    };

    const resolve = (scope: Scope, name: string): CallbackBinding | null => {
      for (let current: Scope | null = scope; current; current = current.parent) {
        const binding = current.bindings.get(name);
        if (binding) return binding;
      }
      return null;
    };

    const isMapCall = (node: Node): node is NodeOfType<"CallExpression"> => {
      if (
        !isCallExpression(node) ||
        node.arguments.length < 1 ||
        node.arguments.some((argument) => isSpreadElement(argument))
      )
        return false;
      const callee = node.callee;
      if (!isMemberExpression(callee)) return false;
      if (callee.computed) {
        return isLiteralString(callee.property) && callee.property.value === "map";
      }
      return isIdentifier(callee.property) && callee.property.name === "map";
    };

    const callbackReturnsJSX = (callback: Node): boolean => {
      if (!isFunctionLike(callback) || callback.async || callback.generator || !callback.body) {
        return false;
      }

      return isBlockStatement(callback.body)
        ? this.options.containsJSXInReturns(callback.body)
        : this.options.containsJSX(callback.body);
    };

    const isLocalModuleSource = (specifier: string): boolean =>
      specifier.startsWith(".") ||
      specifier.startsWith("/") ||
      specifier.startsWith("@/") ||
      specifier.startsWith("~/");

    const companionName = (exportName: string): string => "__vynn_for_" + exportName;
    const companionKeyName = (exportName: string): string => "__vynn_key_" + exportName;

    const createExportSpecifier = (localName: string, exportedName: string): Node =>
      generatedNode({
        type: "ExportSpecifier",
        local: identifier(localName),
        exported: identifier(exportedName),
        exportKind: "value",
      });

    const createCompanionExport = (localName: string, exportNames: string[]): Node =>
      generatedNode({
        type: "ExportNamedDeclaration",
        declaration: null,
        specifiers: exportNames.map((name) =>
          createExportSpecifier(localName, companionName(name)),
        ),
        source: null,
        exportKind: "value",
        attributes: [],
      });

    const createCompanionKeyExport = (localName: string, exportNames: string[]): Node =>
      generatedNode({
        type: "ExportNamedDeclaration",
        declaration: null,
        specifiers: exportNames.map((name) =>
          createExportSpecifier(localName, companionKeyName(name)),
        ),
        source: null,
        exportKind: "value",
        attributes: [],
      });

    const createVariant = (binding: CallbackBinding): string | null => {
      if (!this.options.useFor) {
        if (isComponentName(binding.name)) return binding.name;
        return binding.callback &&
          !binding.callback.async &&
          !binding.callback.generator &&
          callbackReturnsJSX(binding.callback)
          ? binding.name
          : null;
      }

      // A default-exported named component can expose its existing $cmpnt
      // wrapper as the default companion. Other components aren't list callbacks.
      if (isComponentName(binding.name)) {
        // Named PascalCase exports and default components can be passed
        // directly to $for; runtime wrapper metadata supplies their live row
        // props. Lowercase aliases retain companions because their component
        // identity is not apparent from the importing binding name.
        if (binding.variantName) return binding.variantName;

        const companionNames = [...new Set(binding.exportNames)].filter(
          (name) => name !== "default" && !isComponentName(name),
        );

        if (
          companionNames.length > 0 &&
          binding.statement &&
          binding.statementList
        ) {
          let byAnchor = insertions.get(binding.statementList);
          if (!byAnchor) {
            byAnchor = new Map<Node, Node[]>();
            insertions.set(binding.statementList, byAnchor);
          }
          const added = byAnchor.get(binding.statement) ?? [];
          const selectorId = this.options.generateUidIdentifier(binding.name + "Key");

          added.push(
            createCompanionExport(binding.name, companionNames),
            variableDeclaration("const", [
              variableDeclarator(cloneNode(selectorId), voidZero()),
            ]),
            createCompanionKeyExport(selectorId.name, companionNames),
          );
          byAnchor.set(binding.statement, added);
        }

        binding.variantName = binding.name;
        return binding.variantName;
      }

      if (
        !binding.callback ||
        !binding.statement ||
        !binding.statementList ||
        binding.callback.async ||
        binding.callback.generator ||
        (binding.exportNames.length === 0 && !callbackReturnsJSX(binding.callback))
      ) {
        return null;
      }

      // Use one specialized variant for local maps and every exported alias.
      if (binding.variantName) return binding.variantName;

      const variantId = this.options.generateUidIdentifier(binding.name + "For");
      const variantName = variantId.name;
      const clonedCallback = cloneNode(binding.callback);
      if (isFunctionLike(clonedCallback) && isAssignmentPattern(clonedCallback.params[1])) {
        const parameters = [...clonedCallback.params];
        parameters[1] = clonedCallback.params[1].left;
        setNodeProperty(clonedCallback, "params", parameters);
      }
      const listKey = this.options.getMapCallbackKey(clonedCallback);
      let keySelectorStatement: Node | null = null;
      let keySelectorName: string | null = null;

      if (listKey) {
        const itemParameter = binding.callback.params[0];
        if (!this.options.isSupportedForItemParameter(itemParameter)) {
          this.options.throwLocatedError(
            itemParameter ?? binding.callback,
            "Keyed named callbacks support identifier and object-pattern item parameters.",
          );
        }

        this.options.jsxKeyAttributes.add(listKey.attribute);

        // The original callback remains an ordinary function in the module.
        // Treat its key as compiler metadata too, even though the list uses
        // the specialized sibling for reactive item/index parameters.
        const originalListKey = this.options.getMapCallbackKey(binding.callback);
        if (originalListKey) this.options.jsxKeyAttributes.add(originalListKey.attribute);

        // Export a raw-item key selector beside the specialized render callback.
        // The importing module cannot inspect this function's source AST, so the
        // selector must cross the module boundary as compiler metadata.
        if (binding.exportNames.length > 0) {
          const selectorId = this.options.generateUidIdentifier(binding.name + "Key");
          keySelectorName = selectorId.name;
          const selector = this.options.createMapKeySelector(binding.callback, listKey.expression);

          keySelectorStatement = variableDeclaration("const", [
            variableDeclarator(cloneNode(selectorId), selector),
          ]);
        }
      } else if (binding.exportNames.length > 0) {
        // Every exported callback has a companion slot. An undefined selector
        // lets the importing module keep the normal positional behavior when
        // the callback does not declare an explicit row key.
        const selectorId = this.options.generateUidIdentifier(binding.name + "Key");
        keySelectorName = selectorId.name;
        keySelectorStatement = variableDeclaration("const", [
          variableDeclarator(cloneNode(selectorId), voidZero()),
        ]);
      }

      let variantStatement: Node;

      if (isFunctionDeclaration(clonedCallback)) {
        setNodeProperty(clonedCallback, "id", cloneNode(variantId));
        this.options.specializedForCallbacks.add(clonedCallback);
        variantStatement = clonedCallback;
      } else {
        this.options.specializedForCallbacks.add(clonedCallback);
        variantStatement = variableDeclaration("const", [
          variableDeclarator(cloneNode(variantId), clonedCallback),
        ]);
      }

      binding.variantName = variantName;

      let byAnchor = insertions.get(binding.statementList);
      if (!byAnchor) {
        byAnchor = new Map<Node, Node[]>();
        insertions.set(binding.statementList, byAnchor);
      }

      const added = byAnchor.get(binding.statement) ?? [];
      added.push(variantStatement);
      if (keySelectorStatement) added.push(keySelectorStatement);
      if (binding.exportNames.length > 0) {
        const exportNames = [...new Set(binding.exportNames)];
        added.push(createCompanionExport(variantName, exportNames));
        if (keySelectorName) {
          added.push(createCompanionKeyExport(keySelectorName, exportNames));
        }
      }
      byAnchor.set(binding.statement, added);

      return variantName;
    };

    const getImportedCompanion = (binding: CallbackBinding): Node | null => {
      const imported = binding.imported;
      if (
        !imported ||
        imported.typeOnly ||
        imported.namespace ||
        !imported.importedName ||
        !isLocalModuleSource(imported.source)
      ) {
        return null;
      }

      const canAppend =
        imported.statement.importKind !== "type" &&
        getNodeProperty(imported.specifier, "importKind") !== "type" &&
        !(imported.statement.specifiers ?? []).some((specifier: Node) =>
          isType(specifier, "ImportNamespaceSpecifier"),
        );

      const addCompanionImport = (exportedName: string, hint: string): Node => {
        const local = this.options.generateUidIdentifier(hint);
        const addedSpecifier = generatedNode({
          type: "ImportSpecifier",
          imported: identifier(exportedName),
          local: cloneNode(local),
          importKind: "value",
        });

        if (canAppend) {
          imported.statement.specifiers.push(addedSpecifier);
        } else {
          extraImports.push(
            generatedNode({
              type: "ImportDeclaration",
              specifiers: [addedSpecifier],
              source: stringLiteral(imported.source),
              importKind: "value",
              assertions: [],
              attributes: [],
            }),
          );
        }

        return local;
      };

      if (!imported.companionLocal) {
        imported.companionLocal = addCompanionImport(
          companionName(imported.importedName),
          binding.name + "For",
        );
      }

      if (!imported.companionKeyLocal) {
        imported.companionKeyLocal = addCompanionImport(
          companionKeyName(imported.importedName),
          binding.name + "Key",
        );
      }

      return cloneNode(imported.companionLocal);
    };

    const getImportedNamespace = (binding: CallbackBinding): Node | null => {
      const imported = binding.imported;
      if (
        !imported ||
        imported.typeOnly ||
        imported.namespace ||
        !imported.importedName ||
        !isLocalModuleSource(imported.source)
      ) {
        return null;
      }

      if (!imported.companionNamespaceLocal) {
        let local = namespaceImports.get(imported.source);
        if (!local) {
          local = this.options.generateUidIdentifier(binding.name + "Module");
          namespaceImports.set(imported.source, local);
          extraImports.push(
            generatedNode({
              type: "ImportDeclaration",
              specifiers: [
                generatedNode({
                  type: "ImportNamespaceSpecifier",
                  local: cloneNode(local),
                }),
              ],
              source: stringLiteral(imported.source),
              importKind: "value",
              assertions: [],
              attributes: [],
            }),
          );
        }
        imported.companionNamespaceLocal = local;
      }

      return cloneNode(imported.companionNamespaceLocal);
    };

    const visitStatements = (statements: Node[], parent: Scope | null, isRoot = false): void => {
      const scope = createScope(parent, isRoot || !parent);
      collectStatements(statements, scope);
      for (const statement of statements) {
        visitNode(statement, scope, false);
      }
    };

    const visitNode = (node: Node, scope: Scope, renderChild: boolean): void => {
      if (!isNode(node)) return;

      // Only an expression in JSX output can trigger imported callback
      // specialization. Keep ordinary data processing such as items.map(format)
      // unchanged when the return behavior of the imported function is unknown.
      if (isJSXElement(node)) {
        visitNode(node.openingElement, scope, false);
        for (const child of node.children) {
          visitNode(child, scope, true);
        }
        return;
      }

      if (isJSXFragment(node)) {
        for (const child of node.children) {
          visitNode(child, scope, true);
        }
        return;
      }

      if (isJSXExpressionContainer(node)) {
        visitNode(node.expression, scope, renderChild);
        return;
      }

      if (isFunctionLike(node)) {
        const functionScope = createScope(scope, true);
        if (node.id && isIdentifier(node.id)) bind(functionScope, node.id.name);
        for (const parameter of node.params ?? []) {
          for (const name of this.options.collectBindingNames(parameter)) {
            bind(functionScope, name);
          }
        }
        if (node.body) {
          const collectFunctionScopedVars = (current: Node): void => {
            if (!isNode(current) || isFunctionLike(current)) return;
            if (isVariableDeclaration(current) && current.kind === "var") {
              for (const declaration of current.declarations) {
                bindPattern(functionScope, declaration.id, null, null, null, "var");
              }
            }
            forEachChild(current, collectFunctionScopedVars);
          };
          collectFunctionScopedVars(node.body);
          visitNode(node.body, functionScope, false);
        }
        return;
      }

      if (isBlockStatement(node)) {
        visitStatements(node.body, scope);
        return;
      }

      if (isMapCall(node)) {
        const callbackArgument = node.arguments[0];

        if (isIdentifier(callbackArgument)) {
          const binding = resolve(scope, callbackArgument.name);
          if (binding?.callback) {
            const variantName = createVariant(binding);
            if (variantName) {
              this.options.namedMapCallbacks.set(node, identifier(variantName));
              if (!isComponentName(binding.name)) {
                this.options.namedMapCallbackSources.set(node, binding.callback);
              }
            }
          } else if (renderChild && binding?.imported && !binding.imported.typeOnly) {
            const importedName = binding.imported.importedName;
            const isLocalSource = isLocalModuleSource(binding.imported.source);

            if (!this.options.useFor) {
              this.options.namedMapCallbacks.set(node, identifier(callbackArgument.name));
            } else if (
              isLocalSource &&
              (importedName === "default" ||
                (importedName !== null && isComponentName(importedName)))
            ) {
              const importedNamespace = getImportedNamespace(binding);
              if (importedNamespace) {
                this.options.namedMapCallbacks.set(
                  node,
                  generatedNode({
                    type: "LogicalExpression",
                    operator: "??",
                    left: memberExpression(
                      cloneNode(importedNamespace),
                      identifier(companionName(importedName)),
                    ),
                    right: identifier(callbackArgument.name),
                  }),
                );
                this.options.namedMapCallbackKeys.set(
                  node,
                  memberExpression(
                    cloneNode(importedNamespace),
                    identifier(companionKeyName(importedName)),
                  ),
                );
              }
            } else if (isLocalSource) {
              const importedCallback = getImportedCompanion(binding);
              if (importedCallback) {
                this.options.namedMapCallbacks.set(node, importedCallback);
                if (binding.imported?.companionKeyLocal) {
                  this.options.namedMapCallbackKeys.set(
                    node,
                    cloneNode(binding.imported.companionKeyLocal),
                  );
                }
              }
            }
          }
        } else if (
          renderChild &&
          isMemberExpression(callbackArgument) &&
          isIdentifier(callbackArgument.object)
        ) {
          const namespace = resolve(scope, callbackArgument.object.name);
          const propertyName = callbackArgument.computed
            ? getName(callbackArgument.property)
            : isIdentifier(callbackArgument.property)
              ? callbackArgument.property.name
              : null;

          if (
            namespace?.imported?.namespace &&
            namespace.imported.source &&
            isLocalModuleSource(namespace.imported.source) &&
            propertyName
          ) {
            if (this.options.useFor && isComponentName(propertyName)) {
              this.options.namedMapCallbacks.set(
                node,
                generatedNode({
                  type: "LogicalExpression",
                  operator: "??",
                  left: memberExpression(
                    identifier(callbackArgument.object.name),
                    identifier(companionName(propertyName)),
                  ),
                  right: cloneNode(callbackArgument),
                }),
              );
              this.options.namedMapCallbackKeys.set(
                node,
                memberExpression(
                  identifier(callbackArgument.object.name),
                  identifier(companionKeyName(propertyName)),
                ),
              );
            } else {
              this.options.namedMapCallbacks.set(
                node,
                this.options.useFor
                  ? memberExpression(
                      identifier(callbackArgument.object.name),
                      identifier(companionName(propertyName)),
                    )
                  : cloneNode(callbackArgument),
              );
              if (this.options.useFor) {
                this.options.namedMapCallbackKeys.set(
                  node,
                  memberExpression(
                    identifier(callbackArgument.object.name),
                    identifier(companionKeyName(propertyName)),
                  ),
                );
              }
            }
          }
        }
      }

      forEachChild(node, (child) => visitNode(child, scope, renderChild));
    };

    visitStatements(this.options.program.body, null, true);

    // Exported function callbacks need companions even when this module does
    // not use them in a list; their consumers compile independently.
    for (const binding of exportCandidates) {
      createVariant(binding);
    }

    // Insert each variant and its companion export beside the source declaration.
    for (const [statements, byAnchor] of insertions) {
      const rebuilt: Node[] = [];
      for (const statement of statements) {
        rebuilt.push(statement);
        const added = byAnchor.get(statement);
        if (added) rebuilt.push(...added);
      }
      statements.splice(0, statements.length, ...rebuilt);
    }

    if (extraImports.length > 0) {
      const body = this.options.program.body;
      let insertionIndex = 0;

      // Keep directive prologues and existing imports ahead of executable
      // statements when adding compiler-generated companion imports.
      while (insertionIndex < body.length) {
        const statement = body[insertionIndex]!;
        if (
          isImportDeclaration(statement) ||
          (isExpressionStatement(statement) && isLiteralString(statement.expression))
        ) {
          insertionIndex++;
          continue;
        }
        break;
      }

      setNodeProperty(this.options.program, "body", [
        ...body.slice(0, insertionIndex),
        ...extraImports,
        ...body.slice(insertionIndex),
      ]);
    }
  }


}
