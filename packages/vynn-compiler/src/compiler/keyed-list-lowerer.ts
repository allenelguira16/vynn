import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  forEachChild,
  functionExpression,
  generatedNode,
  getJSXAttributeName,
  getNodeProperty,
  getVisitorKeys,
  identifier,
  isArrayPattern,
  isArrowFunctionExpression,
  isAssignmentPattern,
  isBlockStatement,
  isCallExpression,
  isComponentElement,
  isComponentName,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isLiteralString,
  isMemberExpression,
  isNode,
  isNodeArray,
  isObjectPattern,
  isRestElement,
  isReturnStatement,
  isSpreadElement,
  isType,
  isVariableDeclaration,
  memberExpression,
  returnStatement,
  setNodeProperty,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
  voidZero
} from "../ast.ts";

type IdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

type ComponentPropsOptions = {
  allowAdditionalParameters?: boolean;
  stateItem?: boolean;
};

export type KeyedListLowererOptions = {
  program: NodeOfType<"Program">;
  jsxKeyAttributes: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  generatedForExpressions: WeakSet<object>;
  generatedForIndexReferences: WeakSet<object>;
  generatedForItemReferences: WeakSet<object>;
  namedMapCallbacks: WeakMap<object, Node>;
  namedMapCallbackKeys: WeakMap<object, Node>;
  namedMapCallbackSources: WeakMap<object, Node>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: "$for"): NodeOfType<"Identifier">;
  throwLocatedError(node: Node | null | undefined, message: string): never;
  transformExpression(expression: ExpressionNode, allocator: IdentifierAllocator): ExpressionNode;
  transformBlockStatement(block: NodeOfType<"BlockStatement">, allocator: IdentifierAllocator): NodeOfType<"BlockStatement">;
  transformComponentPropsParameter(params: Node[], body: Node, options?: ComponentPropsOptions): Node;
  isSupportedComponentPropPattern(pattern: Node): boolean;
  isFragmentElement(node: Node): boolean;
  getEventAttribute(name: string): { name: string; capture: boolean } | null;
  isTypeOnlyPropRewriteKey(key: string): boolean;
};

export class KeyedListLowerer {
  private readonly program: NodeOfType<"Program">;
  private readonly jsxKeyAttributes: WeakSet<object>;
  private readonly keyedForCallbacks: WeakSet<object>;
  private readonly specializedForCallbacks: WeakSet<object>;
  private readonly generatedForExpressions: WeakSet<object>;
  private readonly generatedForIndexReferences: WeakSet<object>;
  private readonly generatedForItemReferences: WeakSet<object>;
  private readonly namedMapCallbacks: WeakMap<object, Node>;
  private readonly namedMapCallbackKeys: WeakMap<object, Node>;
  private readonly namedMapCallbackSources: WeakMap<object, Node>;
  private readonly generateUidIdentifier: KeyedListLowererOptions["generateUidIdentifier"];
  private readonly getRuntimeHelper: KeyedListLowererOptions["getRuntimeHelper"];
  private readonly throwLocatedError: KeyedListLowererOptions["throwLocatedError"];
  private readonly transformBlockStatement: KeyedListLowererOptions["transformBlockStatement"];
  private readonly transformComponentPropsParameter: KeyedListLowererOptions["transformComponentPropsParameter"];
  private readonly isSupportedComponentPropPattern: KeyedListLowererOptions["isSupportedComponentPropPattern"];
  private readonly isFragmentElement: KeyedListLowererOptions["isFragmentElement"];
  private readonly getEventAttribute: KeyedListLowererOptions["getEventAttribute"];
  private readonly isTypeOnlyPropRewriteKey: KeyedListLowererOptions["isTypeOnlyPropRewriteKey"];
  private readonly expressionLowerer: { transform: KeyedListLowererOptions["transformExpression"] };
  private activeForIndexNames: string[] = [];
  private activeForItemNames: string[] = [];

  constructor(options: KeyedListLowererOptions) {
    this.program = options.program;
    this.jsxKeyAttributes = options.jsxKeyAttributes;
    this.keyedForCallbacks = options.keyedForCallbacks;
    this.specializedForCallbacks = options.specializedForCallbacks;
    this.generatedForExpressions = options.generatedForExpressions;
    this.generatedForIndexReferences = options.generatedForIndexReferences;
    this.generatedForItemReferences = options.generatedForItemReferences;
    this.namedMapCallbacks = options.namedMapCallbacks;
    this.namedMapCallbackKeys = options.namedMapCallbackKeys;
    this.namedMapCallbackSources = options.namedMapCallbackSources;
    this.generateUidIdentifier = options.generateUidIdentifier;
    this.getRuntimeHelper = options.getRuntimeHelper;
    this.throwLocatedError = options.throwLocatedError;
    this.transformBlockStatement = options.transformBlockStatement;
    this.transformComponentPropsParameter = options.transformComponentPropsParameter;
    this.isSupportedComponentPropPattern = options.isSupportedComponentPropPattern;
    this.isFragmentElement = options.isFragmentElement;
    this.getEventAttribute = options.getEventAttribute;
    this.isTypeOnlyPropRewriteKey = options.isTypeOnlyPropRewriteKey;
    this.expressionLowerer = { transform: options.transformExpression };
  }

  prepareNamedMapCallbacks(): void {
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
      const names = this.collectBindingNames(pattern);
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
        ? this.containsJSXInReturns(callback.body)
        : this.containsJSX(callback.body);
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
      // A default-exported named component can expose its existing $cmpnt
      // wrapper as the default companion. Other components aren't list callbacks.
      if (isComponentName(binding.name)) {
        // Components already have a compiled $cmpnt wrapper. It can serve as
        // the render callback directly; component-internal JSX keys are not
        // keys for the parent array, so this companion remains unkeyed.
        if (binding.variantName) return binding.variantName;

        if (
          binding.exportNames.length > 0 &&
          binding.statement &&
          binding.statementList
        ) {
          let byAnchor = insertions.get(binding.statementList);
          if (!byAnchor) {
            byAnchor = new Map<Node, Node[]>();
            insertions.set(binding.statementList, byAnchor);
          }
          const added = byAnchor.get(binding.statement) ?? [];
          const exportNames = [...new Set(binding.exportNames)];
          const selectorId = this.generateUidIdentifier(binding.name + "Key");

          added.push(
            createCompanionExport(binding.name, exportNames),
            variableDeclaration("const", [
              variableDeclarator(cloneNode(selectorId), voidZero()),
            ]),
            createCompanionKeyExport(selectorId.name, exportNames),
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

      const variantId = this.generateUidIdentifier(binding.name + "For");
      const variantName = variantId.name;
      const clonedCallback = cloneNode(binding.callback);
      const listKey = this.getMapCallbackKey(clonedCallback);
      let keySelectorStatement: Node | null = null;
      let keySelectorName: string | null = null;

      if (listKey) {
        const itemParameter = binding.callback.params[0];
        if (!this.isSupportedForItemParameter(itemParameter)) {
          this.throwLocatedError(
            itemParameter ?? binding.callback,
            "Keyed named callbacks support identifier and object-pattern item parameters.",
          );
        }

        this.jsxKeyAttributes.add(listKey.attribute);
        this.keyedForCallbacks.add(clonedCallback);

        // The original callback remains an ordinary function in the module.
        // Treat its key as compiler metadata too, even though the list uses
        // the specialized sibling for reactive item/index parameters.
        const originalListKey = this.getMapCallbackKey(binding.callback);
        if (originalListKey) this.jsxKeyAttributes.add(originalListKey.attribute);

        // Export a raw-item key selector beside the specialized render callback.
        // The importing module cannot inspect this function's source AST, so the
        // selector must cross the module boundary as compiler metadata.
        if (binding.exportNames.length > 0) {
          const selectorId = this.generateUidIdentifier(binding.name + "Key");
          keySelectorName = selectorId.name;
          const selector = this.createMapKeySelector(binding.callback, listKey.expression);

          keySelectorStatement = variableDeclaration("const", [
            variableDeclarator(cloneNode(selectorId), selector),
          ]);
        }
      } else if (binding.exportNames.length > 0) {
        // Every exported callback has a companion slot. An undefined selector
        // lets the importing module keep the normal unkeyed behavior and still
        // issue the missing-key warning in development.
        const selectorId = this.generateUidIdentifier(binding.name + "Key");
        keySelectorName = selectorId.name;
        keySelectorStatement = variableDeclaration("const", [
          variableDeclarator(cloneNode(selectorId), voidZero()),
        ]);
      }

      let variantStatement: Node;

      if (isFunctionDeclaration(clonedCallback)) {
        setNodeProperty(clonedCallback, "id", cloneNode(variantId));
        this.specializedForCallbacks.add(clonedCallback);
        variantStatement = clonedCallback;
      } else {
        this.specializedForCallbacks.add(clonedCallback);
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
        const local = this.generateUidIdentifier(hint);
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
          for (const name of this.collectBindingNames(parameter)) {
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
              this.namedMapCallbacks.set(node, identifier(variantName));
              if (!isComponentName(binding.name)) {
                this.namedMapCallbackSources.set(node, binding.callback);
              }
            }
          } else if (renderChild && binding?.imported) {
            const importedCallback = getImportedCompanion(binding);
            if (importedCallback) {
              this.namedMapCallbacks.set(node, importedCallback);
              if (binding.imported?.companionKeyLocal) {
                this.namedMapCallbackKeys.set(
                  node,
                  cloneNode(binding.imported.companionKeyLocal),
                );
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
            this.namedMapCallbacks.set(
              node,
              memberExpression(
                identifier(callbackArgument.object.name),
                identifier(companionName(propertyName)),
              ),
            );
            this.namedMapCallbackKeys.set(
              node,
              memberExpression(
                identifier(callbackArgument.object.name),
                identifier(companionKeyName(propertyName)),
              ),
            );
          }
        }
      }

      forEachChild(node, (child) => visitNode(child, scope, renderChild));
    };

    visitStatements(this.program.body, null, true);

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
      setNodeProperty(this.program, "body", [...this.program.body, ...extraImports]);
    }
  }

  private getForIndexName(parameter: Node | null | undefined): string | null {
    if (isIdentifier(parameter)) return parameter.name;
    if (isAssignmentPattern(parameter) && isIdentifier(parameter.left)) return parameter.left.name;
    return null;
  }

  private getForItemName(parameter: Node | null | undefined): string | null {
    return isIdentifier(parameter) ? parameter.name : null;
  }

  private isSupportedForItemParameter(parameter: Node | null | undefined): boolean {
    return (
      isIdentifier(parameter) ||
      (isObjectPattern(parameter) && this.isSupportedComponentPropPattern(parameter))
    );
  }

  private createMapKeySelector(callback: Node, expression: ExpressionNode): Node {
    if (!isFunctionLike(callback) || !callback.params[0]) {
      this.throwLocatedError(callback, "A keyed list callback must declare an item parameter.");
    }

    const parameters: Node[] = [cloneNode(callback.params[0])];
    const indexName = this.getForIndexName(callback.params[1]);
    if (
      callback.params[1] &&
      indexName &&
      this.referencesIdentifier(expression, indexName)
    ) {
      parameters.push(cloneNode(callback.params[1]));
    }

    let body: Node = blockStatement([returnStatement(cloneNode(expression))]);
    body = this.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
    });

    return isArrowFunctionExpression(callback)
      ? arrowFunctionExpression(parameters, body)
      : functionExpression(null, parameters, body);
  }

  transformForCallbackItemParameter(
    parameters: Node[],
    body: NodeOfType<"BlockStatement">,
  ): NodeOfType<"BlockStatement">;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node {
    const pattern = parameters[0];
    if (!isObjectPattern(pattern)) return body;

    if (!this.isSupportedComponentPropPattern(pattern)) {
      this.throwLocatedError(
        pattern,
        "Keyed list callbacks support identifier and object-pattern item parameters.",
      );
    }

    return this.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
      stateItem: true,
    });
  }

  /**
   * Event handlers and refs are attached during callback evaluation rather
   * than through a reactive attribute effect. Keep the normal row range for
   * callbacks that declare either so item replacement can reevaluate them.
   */
  private hasRowLifecycleBindings(node: Node): boolean {
    let found = false;

    const visit = (current: Node): void => {
      if (found) return;

      if (isJSXElement(current)) {
        // Nested components must be reevaluated when a keyed row's item cell
        // changes. Keep those callbacks on the ordinary reactive row range.
        if (isComponentElement(current) && !this.isFragmentElement(current)) {
          found = true;
          return;
        }

        for (const attribute of current.openingElement.attributes) {
          if (!isJSXAttribute(attribute)) continue;

          const name = getJSXAttributeName(attribute.name);
          if (name === "ref" || this.getEventAttribute(name)) {
            found = true;
            return;
          }
        }
      }

      forEachChild(current, visit);
    };

    visit(node);
    return found;
  }

  /**
   * Extract a key from one directly returned JSX element. An imported Vynn
   * Fragment is also a valid single logical root; its key belongs to the full
   * sibling range rather than to any one DOM element.
   */
  private getMapCallbackKey(
    callback: Node,
  ): { expression: ExpressionNode; attribute: Node } | null {
    if (!isFunctionLike(callback)) {
      return null;
    }

    let root: NodeOfType<"JSXElement"> | null = null;
    if (isBlockStatement(callback.body)) {
      const returns = callback.body.body.filter(isReturnStatement);
      if (returns.length === 1 && isJSXElement(returns[0].argument)) {
        root = returns[0].argument;
      }
    } else if (isJSXElement(callback.body)) {
      root = callback.body;
    }

    if (!root) return null;

    let keyAttribute: Node | undefined;
    for (const attribute of root.openingElement.attributes) {
      if (!isJSXAttribute(attribute) || getJSXAttributeName(attribute.name) !== "key") {
        continue;
      }
      if (keyAttribute) {
        this.throwLocatedError(attribute, "A list row can only declare one key attribute.");
      }
      keyAttribute = attribute;
    }

    if (!keyAttribute || !isJSXAttribute(keyAttribute)) return null;

    const value = keyAttribute.value;
    if (isJSXExpressionContainer(value)) {
      if (isJSXEmptyExpression(value.expression) || !isExpression(value.expression)) {
        this.throwLocatedError(value, "A list row key must contain an expression.");
      }
      return {
        expression: cloneNode(value.expression) as ExpressionNode,
        attribute: keyAttribute,
      };
    }

    if (isLiteralString(value)) {
      return { expression: stringLiteral(value.value), attribute: keyAttribute };
    }

    this.throwLocatedError(
      keyAttribute,
      "A list row key must be a string literal or a JSX expression.",
    );
  }

  private referencesIdentifier(node: Node, name: string): boolean {
    if (isIdentifier(node) && node.name === name) return true;

    let found = false;
    forEachChild(node, (child) => {
      if (!found && this.referencesIdentifier(child, name)) found = true;
    });
    return found;
  }

  private containsJSXKey(node: Node): boolean {
    let found = false;

    const visit = (current: Node, isRoot = false): void => {
      if (found || (!isRoot && isFunctionLike(current))) return;

      if (isJSXElement(current)) {
        for (const attribute of current.openingElement.attributes) {
          if (isJSXAttribute(attribute) && getJSXAttributeName(attribute.name) === "key") {
            found = true;
            return;
          }
        }
      }

      forEachChild(current, (child) => visit(child));
    };

    visit(node, true);
    return found;
  }

  collectBindingNames(
    node: Node | null | undefined,
    names = new Set<string>(),
  ): Set<string> {
    if (!node) return names;
    if (isIdentifier(node)) {
      names.add(node.name);
      return names;
    }
    if (isRestElement(node)) return this.collectBindingNames(node.argument, names);
    if (isAssignmentPattern(node)) return this.collectBindingNames(node.left, names);
    if (isObjectPattern(node)) {
      for (const property of node.properties) {
        if (isRestElement(property)) this.collectBindingNames(property.argument, names);
        else if (isType(property, "Property")) this.collectBindingNames(property.value, names);
      }
      return names;
    }
    if (isArrayPattern(node)) {
      for (const element of node.elements as Array<Node | null>) {
        if (element) this.collectBindingNames(element, names);
      }
    }
    return names;
  }

  withForCallback<T>(
    parameters: Node[],
    callback: () => T,
    keyed = false,
  ): T {
    const previousIndices = this.activeForIndexNames;
    const previousItems = this.activeForItemNames;
    const shadowed = new Set<string>();
    for (const parameter of parameters) this.collectBindingNames(parameter, shadowed);

    const nextIndices = previousIndices.filter((name) => !shadowed.has(name));
    const nextItems = previousItems.filter((name) => !shadowed.has(name));
    const indexName = this.getForIndexName(parameters[1]);
    const itemName = keyed ? this.getForItemName(parameters[0]) : null;

    this.activeForIndexNames = indexName ? [...nextIndices, indexName] : nextIndices;
    this.activeForItemNames = itemName ? [...nextItems, itemName] : nextItems;

    try {
      return callback();
    } finally {
      this.activeForIndexNames = previousIndices;
      this.activeForItemNames = previousItems;
    }
  }

  withShadowedForIndices<T>(parameters: Node[], callback: () => T): T {
    const previousIndices = this.activeForIndexNames;
    const previousItems = this.activeForItemNames;
    const shadowed = new Set<string>();
    for (const parameter of parameters) this.collectBindingNames(parameter, shadowed);

    this.activeForIndexNames = previousIndices.filter((name) => !shadowed.has(name));
    this.activeForItemNames = previousItems.filter((name) => !shadowed.has(name));

    try {
      return callback();
    } finally {
      this.activeForIndexNames = previousIndices;
      this.activeForItemNames = previousItems;
    }
  }

  transformForItemReference(expression: ExpressionNode): ExpressionNode {
    if (!isIdentifier(expression) || !this.activeForItemNames.includes(expression.name)) {
      return expression;
    }
    const result = memberExpression(identifier(expression.name), identifier("value"));
    this.generatedForItemReferences.add(result);
    return result;
  }

  transformForIndexReference(expression: ExpressionNode): ExpressionNode {
    if (!isIdentifier(expression) || !this.activeForIndexNames.includes(expression.name))
      return expression;
    const result = memberExpression(identifier(expression.name), identifier("value"));
    this.generatedForIndexReferences.add(result);
    return result;
  }

  private containsJSXInReturns(node: Node | null | undefined): boolean {
    if (!node || isFunctionLike(node)) return false;
    if (isReturnStatement(node)) return this.containsJSX(node.argument);

    for (const key of getVisitorKeys(node)) {
      if (this.isTypeOnlyPropRewriteKey(key)) continue;
      const value = getNodeProperty(node, key);

      if (isNodeArray(value)) {
        for (const child of value) {
          if (isNode(child) && this.containsJSXInReturns(child)) return true;
        }
      } else if (isNode(value) && this.containsJSXInReturns(value)) {
        return true;
      }
    }
    return false;
  }

  containsJSX(node: Node | null | undefined): boolean {
    if (!node) return false;
    if (isJSXElement(node) || isJSXFragment(node)) return true;
    if (isCallExpression(node) && this.isJSXMapExpression(node)) return true;
    if (isFunctionLike(node)) return false;
    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value) if (isNode(child) && this.containsJSX(child)) return true;
      } else if (isNode(value) && this.containsJSX(value)) return true;
    }
    return false;
  }

  private mapCallbackReturnsJSX(callback: Node): boolean {
    if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) return false;
    if (callback.async || callback.generator) return false;

    return isBlockStatement(callback.body)
      ? this.containsJSXInReturns(callback.body)
      : this.containsJSX(callback.body);
  }

  isJSXMapExpression(expression: Node): boolean {
    if (
      !isCallExpression(expression) ||
      expression.arguments.length < 1 ||
      expression.arguments.some((argument) => isSpreadElement(argument))
    )
      return false;
    const callee = expression.callee;
    if (!isMemberExpression(callee)) return false;
    if (callee.computed) {
      if (!isLiteralString(callee.property) || callee.property.value !== "map") return false;
    } else if (!isIdentifier(callee.property) || callee.property.name !== "map") {
      return false;
    }
    if (this.namedMapCallbacks.has(expression)) return true;

    const callback = expression.arguments[0];
    return isExpression(callback) && this.mapCallbackReturnsJSX(callback);
  }

  createArrayIdentityFor(array: ExpressionNode): ExpressionNode {
    const item = this.generateUidIdentifier("item");
    const result = callExpression(this.getRuntimeHelper("$for"), [
      arrowFunctionExpression([], array),
      arrowFunctionExpression([item], cloneNode(item)),
    ]);
    this.generatedForExpressions.add(result);
    return result;
  }

  createMapFor(
    expression: NodeOfType<"CallExpression">,
    allocator: IdentifierAllocator,
  ): ExpressionNode {
    const callee = expression.callee;
    if (!isMemberExpression(callee)) {
      this.throwLocatedError(expression, "Vynn `$for` requires a `.map()` call.");
    }
    const source = callee.object;
    const callback = expression.arguments[0];
    if (!isExpression(source)) {
      this.throwLocatedError(source, "Vynn `$for` map source must be an expression.");
    }
    if (!isExpression(callback)) {
      this.throwLocatedError(expression, "Vynn `$for` requires a map callback expression.");
    }

    const transformedSource = this.expressionLowerer.transform(source, allocator);

    // Local named callbacks retain their source node so the selector can be
    // generated even though the call site points at a specialized variant.
    const callbackSource = this.namedMapCallbackSources.get(expression) ?? callback;
    const listKey = this.getMapCallbackKey(callbackSource);
    // Determine this before transforming the callback body into runtime calls.
    const stableIntrinsicRow =
      !!listKey &&
      isArrowFunctionExpression(callbackSource) &&
      isJSXElement(callbackSource.body) &&
      !isComponentElement(callbackSource.body) &&
      !this.hasRowLifecycleBindings(callbackSource.body);
    // An omitted map index cannot be observed by the callback. Avoid creating
    // one reactive state cell per row when the callback has only an item arg.
    const trackIndex = !(
      isArrowFunctionExpression(callbackSource) &&
      callbackSource.params.length === 1 &&
      isIdentifier(callbackSource.params[0])
    );
    if (!listKey && isFunctionLike(callbackSource) && this.containsJSXKey(callbackSource)) {
      this.throwLocatedError(
        callbackSource,
        "A list key must be placed on the single JSX element directly returned by the .map() callback. Conditional and multiple roots are not supported yet.",
      );
    }
    const importedKeySelector = this.namedMapCallbackKeys.get(expression);
    let keySelector: Node | undefined = importedKeySelector
      ? cloneNode(importedKeySelector)
      : undefined;

    if (listKey) {
      if (
        !isFunctionLike(callbackSource) ||
        !this.isSupportedForItemParameter(callbackSource.params[0])
      ) {
        this.throwLocatedError(
          callbackSource,
          "Keyed list callbacks support identifier and object-pattern item parameters.",
        );
      }

      this.jsxKeyAttributes.add(listKey.attribute);
      keySelector = this.createMapKeySelector(callbackSource, listKey.expression);
      if (
        expression.arguments.length > 1 &&
        !isType(callbackSource, "ArrowFunctionExpression") &&
        isExpression(expression.arguments[1])
      ) {
        // Array#map's thisArg applies to ordinary function callbacks, not
        // arrows. Preserve the same receiver for the generated key selector.
        keySelector = callExpression(
          memberExpression(keySelector, identifier("bind")),
          [this.expressionLowerer.transform(expression.arguments[1], allocator)],
        );
      }
    } else if (keySelector && expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        const transformedThisArg = this.expressionLowerer.transform(
          cloneNode(thisArg) as ExpressionNode,
          allocator,
        );
        keySelector = conditionalExpression(
          binaryExpression("!==", cloneNode(keySelector), voidZero()),
          callExpression(
            memberExpression(cloneNode(keySelector), identifier("bind")),
            [transformedThisArg],
          ),
          voidZero(),
        );
      }
    }

    // Named callbacks use a specialized sibling so ordinary calls to the
    // original function continue receiving ordinary numeric map indices.
    const namedCallback = this.namedMapCallbacks.get(expression);
    let transformedCallback: Node;

    if (namedCallback) {
      transformedCallback = cloneNode(namedCallback);
    } else {
      if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) {
        this.throwLocatedError(callback, "Vynn `$for` requires a function callback.");
      }

      transformedCallback = this.withForCallback(callback.params, () => {
        if (listKey) {
          setNodeProperty(
            callback,
            "body",
            this.transformForCallbackItemParameter(callback.params, callback.body),
          );
        }

        if (isArrowFunctionExpression(callback)) {
          const callbackBody = callback.body;
          if (isBlockStatement(callbackBody)) {
            setNodeProperty(
              callback,
              "body",
              this.transformBlockStatement(callbackBody, allocator),
            );
          } else if (isExpression(callbackBody)) {
            setNodeProperty(
              callback,
              "body",
              this.expressionLowerer.transform(callbackBody, allocator),
            );
          }
        } else {
          setNodeProperty(callback, "body", this.transformBlockStatement(callback.body, allocator));
        }
        return callback;
      }, listKey !== null);
    }

    if (expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        transformedCallback = callExpression(
          memberExpression(transformedCallback, identifier("bind")),
          [this.expressionLowerer.transform(thisArg, allocator)],
        );
      }
    }

    const args = [
      arrowFunctionExpression([], transformedSource),
      transformedCallback,
    ];
    args.push(keySelector ?? voidZero());
    // The runtime decides whether the imported selector is defined. Keeping
    // this enabled for every compiler-generated map makes imported callbacks
    // participate in the same development-only missing-key warning.
    args.push(booleanLiteral(true));

    // A direct intrinsic JSX root has no callback-level reactive work outside
    // its own compiled bindings. Those bindings already subscribe to keyed
    // item state, so the runtime can render the row directly without allocating
    // a second $nodes range, two marker nodes, and an extra render computation.
    args.push(booleanLiteral(stableIntrinsicRow));
    args.push(booleanLiteral(trackIndex));

    const result = callExpression(this.getRuntimeHelper("$for"), args);
    this.generatedForExpressions.add(result);
    return result;
  }

}
