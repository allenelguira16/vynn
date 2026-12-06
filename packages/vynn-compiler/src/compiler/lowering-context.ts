/**
 * Composition root for the compiler's lowering passes.
 *
 * Parsing, semantic analysis, printing, source maps, and public transform
 * orchestration belong to compiler/transform.ts. This context owns shared
 * compiler state and wires the focused lowering passes together.
 */

import type { ModuleAnalysis } from "./analyze.ts";
import { ControlFlowLowerer } from "./control-flow-lowerer.ts";
import { TemplateFactoryRegistry } from "./template-factory.ts";
import { ComponentLowerer } from "./component-lowerer.ts";
import { ExpressionLowerer } from "./expression-lowerer.ts";
import { HostElementLowerer } from "./host-element-lowerer.ts";
import { KeyedListLowerer } from "./keyed-list-lowerer.ts";
import { ComponentPropsLowerer } from "./component-props-lowerer.ts";
import { DocumentHeadLowerer } from "./document-head-lowerer.ts";
import { TemplateLowerer } from "./template-lowerer.ts";
import { StatementLowerer } from "./statement-lowerer.ts";
import { ComponentFunctionLowerer } from "./component-function-lowerer.ts";
import { RuntimeImportRegistry, type RuntimeHelperName } from "./runtime-import-registry.ts";
import { ModuleLowerer } from "./module-lowerer.ts";
import { FragmentLowerer } from "./fragment-lowerer.ts";

import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";

import {
  arrayExpression,
  arrowFunctionExpression,
  blockStatement,
  callExpression,
  forEachChild,
  getJSXIdentifierName as getJSXIdentifierNameFromAST,
  getNodeProperty,
  identifier,
  inheritSourceLocation,
  isComponentElement,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isJSXElement,
  isJSXFragment,
  isJSXIdentifier,
  isLiteralString,
  isType,
  returnStatement,
  voidZero,
} from "../ast.ts";




type IdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};



export type LoweredVynnModule = {
  program: NodeOfType<"Program">;
  isPureCall(node: unknown): boolean;
};

/** Compose and execute the lowering passes for one parsed module. */
export function lowerVynnModule(
  program: NodeOfType<"Program">,
  filename: string,
  analysis: ModuleAnalysis,
): LoweredVynnModule {
  const context = new LoweringContext(program, filename, analysis);
  context.transformProgram();

  return {
    program,
    isPureCall: (node) => context.shouldAnnotatePureCall(node),
  };
}

class LoweringContext {
  private readonly program: NodeOfType<"Program">;
  private readonly filename: string;
  private readonly runtimeImportRegistry: RuntimeImportRegistry;
  private readonly templateStatements: Node[] = [];
  private readonly templateFactoryRegistry: TemplateFactoryRegistry;
  private readonly componentLowerer: ComponentLowerer;
  private readonly expressionLowerer: ExpressionLowerer;
  private readonly controlFlowLowerer: ControlFlowLowerer;
  private readonly hostElementLowerer: HostElementLowerer;
  private readonly keyedListLowerer: KeyedListLowerer;
  private readonly componentPropsLowerer: ComponentPropsLowerer;
  private readonly documentHeadLowerer: DocumentHeadLowerer;
  private readonly templateLowerer: TemplateLowerer;
  private readonly statementLowerer: StatementLowerer;
  private readonly componentFunctionLowerer: ComponentFunctionLowerer;
  private readonly moduleLowerer: ModuleLowerer;
  private readonly fragmentLowerer: FragmentLowerer;
  private readonly generatedForExpressions = new WeakSet<object>();
  private readonly generatedIfExpressions = new WeakSet<object>();
  private readonly generatedForIndexReferences = new WeakSet<object>();
  private readonly generatedForItemReferences = new WeakSet<object>();
  private readonly jsxKeyAttributes: WeakSet<object>;
  private readonly fragmentComponentNames = new Set<string>();
  private readonly keyedForCallbacks = new WeakSet<object>();
  /**
   * Named .map() calls that must use a callback variant with a reactive index.
   */
  private readonly namedMapCallbacks = new WeakMap<object, Node>();
  private readonly namedMapCallbackKeys = new WeakMap<object, Node>();
  private readonly namedMapCallbackSources = new WeakMap<object, Node>();
  /** Function nodes cloned specifically for a named Vynn list callback. */
  private readonly specializedForCallbacks = new WeakSet<object>();
  private readonly usedNames: Set<string>;
  private readonly svgDescendants: WeakSet<object>;

  shouldAnnotatePureCall(node: unknown): boolean {
    return this.templateFactoryRegistry.isPureCall(node);
  }

  constructor(program: NodeOfType<"Program">, filename: string, analysis: ModuleAnalysis) {
    this.program = program;
    this.filename = filename;
    this.usedNames = analysis.usedNames;
    this.svgDescendants = analysis.svgDescendants;
    this.jsxKeyAttributes = analysis.keyedAttributes;
    this.runtimeImportRegistry = new RuntimeImportRegistry({
      program: this.program,
      generateUidIdentifier: (hint, prefix) => this.generateUidIdentifier(hint, prefix),
    });
    this.templateFactoryRegistry = new TemplateFactoryRegistry({
      createIdentifier: (hint) => this.generateUidIdentifier(hint),
      getTemplateHelper: () => this.getRuntimeHelper("$template"),
      appendStatement: (statement) => this.templateStatements.push(statement),
    });

    this.componentPropsLowerer = new ComponentPropsLowerer({
      usedNames: this.usedNames,
      generateUidIdentifier: (hint) => this.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
    });

    this.componentLowerer = new ComponentLowerer({
      jsxKeyAttributes: this.jsxKeyAttributes,
      createIdentifier: (hint) => this.generateUidIdentifier(hint),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      transformStatementExpression: (expression, allocator, statements, dynamicExpressions) =>
        this.transformStatementContextExpression(
          expression,
          allocator,
          statements,
          dynamicExpressions,
        ),
      createElement: (node, allocator, statements) =>
        this.createElement(node, allocator, statements),
      createFragment: (node, allocator, statements, dynamicExpressions) =>
        this.fragmentLowerer.createFragmentInStatements(node, allocator, statements, dynamicExpressions),
      createComponentCall: (node, allocator) =>
        this.componentLowerer.createCall(node, allocator),
      isFragmentElement: (node) => this.isFragmentElement(node),
      isForExpression: (node) => this.isForExpression(node),
      isIfExpression: (node) => this.isIfExpression(node),
      isNodesExpression: (node) => this.isNodesExpression(node),
      createDynamicExpression: (expression) => this.createDynamicExpression(expression),
    });

    this.expressionLowerer = new ExpressionLowerer({
      generatedForExpressions: this.generatedForExpressions,
      generatedIfExpressions: this.generatedIfExpressions,
      generatedForIndexReferences: this.generatedForIndexReferences,
      generatedForItemReferences: this.generatedForItemReferences,
      specializedForCallbacks: this.specializedForCallbacks,
      keyedForCallbacks: this.keyedForCallbacks,
      transformForItemReference: (expression) => this.transformForItemReference(expression),
      transformForIndexReference: (expression) => this.transformForIndexReference(expression),
      isJSXMapExpression: (expression) => this.isJSXMapExpression(expression),
      createMapFor: (expression, allocator) => this.createMapFor(expression, allocator),
      containsJSX: (node) => this.containsJSX(node),
      createArrayIdentityFor: (array) => this.createArrayIdentityFor(array),
      isFragmentElement: (node) => this.isFragmentElement(node),
      createComponentCall: (node, allocator) =>
        this.componentLowerer.createCall(node, allocator),
      createElement: (node, allocator) => this.createElement(node, allocator),
      createNestedFragment: (node, allocator, dynamicExpressions) =>
        this.fragmentLowerer.createNestedFragment(node, allocator, dynamicExpressions),
      createIfExpression: (test, consequent, alternate, consequentSource, alternateSource) =>
        this.createIfExpression(test, consequent, alternate, consequentSource, alternateSource),
      createRenderableDynamicExpression: (expression) =>
        this.createRenderableDynamicExpression(expression),
      transformForCallbackItemParameter: (parameters, body) =>
        this.transformForCallbackItemParameter(parameters, body),
      transformBlockStatement: (block, allocator) =>
        this.transformBlockStatement(block, allocator),
      withForCallback: (parameters, callback, keyed) =>
        this.withForCallback(parameters, callback, keyed),
      withShadowedForIndices: (parameters, callback) =>
        this.withShadowedForIndices(parameters, callback),
      isTypeOnlyPropRewriteKey: (key) => this.componentPropsLowerer.isTypeOnlyPropRewriteKey(key),
    });

    this.controlFlowLowerer = new ControlFlowLowerer({
      generatedIfExpressions: this.generatedIfExpressions,
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
      getRegisteredRuntimeHelper: (name) => this.runtimeImportRegistry.getRegisteredRuntimeHelper(name),
      generateUidIdentifier: (hint) => this.generateUidIdentifier(hint),
      containsJSX: (node) => this.containsJSX(node),
    });

    // Only an explicitly imported Vynn Fragment marker is compiler syntax.
    // A name-only import check is unsafe because parameters and local variables
    // can shadow the import. Conservatively disable the marker for a local name
    // if any other value binding with that name exists in the module.
    const importedFragments = new Set<string>();
    for (const statement of program.body) {
      if (
        !isImportDeclaration(statement) ||
        statement.source?.value !== "vynn" ||
        statement.importKind === "type"
      ) continue;

      for (const specifier of statement.specifiers) {
        if (
          !isImportSpecifier(specifier) ||
          !isIdentifier(specifier.local) ||
          getNodeProperty(specifier, "importKind") === "type"
        ) continue;
        const importedName = isIdentifier(specifier.imported)
          ? specifier.imported.name
          : isLiteralString(specifier.imported)
            ? specifier.imported.value
            : null;
        if (importedName === "Fragment") importedFragments.add(specifier.local.name);
      }
    }

    const shadowedFragments = new Set<string>();
    const collectPatternNames = (pattern: Node, names: Set<string>): void => {
      if (isIdentifier(pattern)) {
        names.add(pattern.name);
        return;
      }
      if (
        isType(pattern, "RestElement") ||
        isType(pattern, "AssignmentPattern") ||
        isType(pattern, "TSParameterProperty")
      ) {
        const child = isType(pattern, "RestElement")
          ? pattern.argument
          : isType(pattern, "AssignmentPattern")
            ? pattern.left
            : pattern.parameter;
        if (child) collectPatternNames(child, names);
        return;
      }
      if (isType(pattern, "ArrayPattern")) {
        for (const element of pattern.elements) {
          if (element) collectPatternNames(element, names);
        }
        return;
      }
      if (isType(pattern, "ObjectPattern")) {
        for (const property of pattern.properties) {
          if (isType(property, "RestElement")) {
            collectPatternNames(property.argument, names);
          } else if (isType(property, "Property")) {
            collectPatternNames(property.value, names);
          }
        }
      }
    };

    const findShadowedFragments = (node: Node): void => {
      if (isType(node, "VariableDeclarator")) {
        const names = new Set<string>();
        collectPatternNames(node.id, names);
        for (const name of names) {
          if (importedFragments.has(name)) shadowedFragments.add(name);
        }
      } else if (
        isType(node, "FunctionDeclaration") ||
        isType(node, "FunctionExpression") ||
        isType(node, "ArrowFunctionExpression")
      ) {
        const names = new Set<string>();
        if (node.id && isIdentifier(node.id)) names.add(node.id.name);
        for (const parameter of node.params) collectPatternNames(parameter, names);
        for (const name of names) {
          if (importedFragments.has(name)) shadowedFragments.add(name);
        }
      } else if (
        isType(node, "ClassDeclaration") ||
        isType(node, "ClassExpression")
      ) {
        if (node.id && isIdentifier(node.id) && importedFragments.has(node.id.name)) {
          shadowedFragments.add(node.id.name);
        }
      } else if (isType(node, "CatchClause") && node.param) {
        const names = new Set<string>();
        collectPatternNames(node.param, names);
        for (const name of names) {
          if (importedFragments.has(name)) shadowedFragments.add(name);
        }
      } else if (isType(node, "ImportDeclaration") && node.source?.value !== "vynn") {
        for (const specifier of node.specifiers) {
          if (specifier.local && isIdentifier(specifier.local) && importedFragments.has(specifier.local.name)) {
            shadowedFragments.add(specifier.local.name);
          }
        }
      }

      forEachChild(node, findShadowedFragments);
    };

    findShadowedFragments(program);
    for (const name of importedFragments) {
      if (!shadowedFragments.has(name)) this.fragmentComponentNames.add(name);
    }

    this.documentHeadLowerer = new DocumentHeadLowerer({
      jsxKeyAttributes: this.jsxKeyAttributes,
      svgDescendants: this.svgDescendants,
      documentHeadElements: analysis.documentHeadElements,
      documentHeadContentElements: analysis.documentHeadContentElements,
      getJSXIdentifierName: (name) => this.getJSXIdentifierName(name),
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
      isFragmentElement: (node) => this.isFragmentElement(node),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createComponentCall: (node, allocator) =>
        this.componentLowerer.createCall(node, allocator),
      createNestedFragment: (node, allocator, dynamicExpressions) =>
        this.createNestedFragment(node, allocator, dynamicExpressions),
      createComponentGetterBody: (expression, allocator) =>
        this.componentLowerer.createGetterBody(expression, allocator),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.hostElementLowerer = new HostElementLowerer({
      jsxKeyAttributes: this.jsxKeyAttributes,
      templateFactoryRegistry: this.templateFactoryRegistry,
      getJSXIdentifierName: (name) => this.getJSXIdentifierName(name),
      createHeadRegistration: (node, tagName, allocator) =>
        this.documentHeadLowerer.createHeadRegistration(node, tagName, allocator),
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
      generateUidIdentifier: (hint) => this.generateUidIdentifier(hint),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createFragmentInStatements: (fragment, allocator, statements, dynamicExpressions) =>
        this.fragmentLowerer.createFragmentInStatements(fragment, allocator, statements, dynamicExpressions),
      createComponentCall: (node, allocator) => this.componentLowerer.createCall(node, allocator),
      createElement: (node, allocator, statements) =>
        this.createElement(node, allocator, statements),
      isFragmentElement: (node) => this.isFragmentElement(node),
      isForExpression: (expression) => this.isForExpression(expression),
      isIfExpression: (expression) => this.isIfExpression(expression),
      isNodesExpression: (expression) => this.isNodesExpression(expression),
    });

    this.keyedListLowerer = new KeyedListLowerer({
      program: this.program,
      jsxKeyAttributes: this.jsxKeyAttributes,
      keyedForCallbacks: this.keyedForCallbacks,
      specializedForCallbacks: this.specializedForCallbacks,
      generatedForExpressions: this.generatedForExpressions,
      generatedForIndexReferences: this.generatedForIndexReferences,
      generatedForItemReferences: this.generatedForItemReferences,
      namedMapCallbacks: this.namedMapCallbacks,
      namedMapCallbackKeys: this.namedMapCallbackKeys,
      namedMapCallbackSources: this.namedMapCallbackSources,
      generateUidIdentifier: (hint) => this.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      transformBlockStatement: (block, allocator) =>
        this.transformBlockStatement(block, allocator),
      transformComponentPropsParameter: (params, body, options) =>
        this.componentPropsLowerer.transformComponentPropsParameter(params, body, options),
      isSupportedComponentPropPattern: (pattern) =>
        this.componentPropsLowerer.isSupportedComponentPropPattern(pattern),
      isFragmentElement: (node) => this.isFragmentElement(node),
      getEventAttribute: (name) => this.getEventAttribute(name),
      isTypeOnlyPropRewriteKey: (key) => this.isTypeOnlyPropRewriteKey(key),
    });

    this.templateLowerer = new TemplateLowerer({
      svgDescendants: this.svgDescendants,
      templateFactoryRegistry: this.templateFactoryRegistry,
      generateUidIdentifier: (hint) => this.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.getRuntimeHelper(name),
      isFragmentElement: (node) => this.isFragmentElement(node),
      isHoistableHeadElement: (node, tagName) =>
        this.documentHeadLowerer.isHoistableHeadElement(node, tagName),
      assertDocumentStructure: (node, directElementTags) =>
        this.documentHeadLowerer.assertDocumentStructure(node, directElementTags),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createComponentCall: (node, allocator) =>
        this.componentLowerer.createCall(node, allocator),
      createElement: (node, allocator) => this.createElement(node, allocator),
      createRef: (elementId, expression) => this.createRef(elementId, expression),
      createSpreadAttribute: (elementId, expression) =>
        this.createSpreadAttribute(elementId, expression),
      createAttribute: (elementId, name, expression) =>
        this.createAttribute(elementId, name, expression),
      createEvent: (elementId, event, expression, capture) =>
        this.createEvent(elementId, event, expression, capture),
      createInsert: (elementId, expression, slotId) =>
        this.createInsert(elementId, expression, slotId),
    });

    this.componentFunctionLowerer = new ComponentFunctionLowerer({
      filename: this.filename,
      createIdentifierAllocator: () => this.createIdentifierAllocator(),
      transformComponentPropsParameter: (params, body) =>
        this.componentPropsLowerer.transformComponentPropsParameter(params, body),
      transformBlockStatement: (block, allocator) =>
        this.statementLowerer.transformBlockStatement(block, allocator),
      transformStatementContextExpression: (expression, allocator, statements, dynamicExpressions) =>
        this.transformStatementContextExpression(
          expression,
          allocator,
          statements,
          dynamicExpressions,
        ),
      getComponentHelper: () => this.getRuntimeHelper("$cmpnt"),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });

    this.statementLowerer = new StatementLowerer({
      specializedForCallbacks: this.specializedForCallbacks,
      keyedForCallbacks: this.keyedForCallbacks,
      isTypeOnlyPropRewriteKey: (key) => this.componentPropsLowerer.isTypeOnlyPropRewriteKey(key),
      createIdentifierAllocator: () => this.createIdentifierAllocator(),
      getScopeHelper: () => this.getRuntimeHelper("$scope"),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      transformStatementContextExpression: (expression, allocator, statements, dynamicExpressions) =>
        this.transformStatementContextExpression(
          expression,
          allocator,
          statements,
          dynamicExpressions,
        ),
      transformComponentDeclaration: (node) => this.componentFunctionLowerer.transformComponentDeclaration(node),
      transformComponentVariable: (declaration) => this.componentFunctionLowerer.transformComponentVariable(declaration),
      createComponentFunction: (name, params, body, generator, async, source) =>
        this.componentFunctionLowerer.createComponentFunction(name, params, body, generator, async, source),
      transformForCallbackItemParameter: (parameters, body) =>
        this.transformForCallbackItemParameter(parameters, body),
      withForCallback: (parameters, callback, keyed) =>
        this.withForCallback(parameters, callback, keyed),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });

    this.fragmentLowerer = new FragmentLowerer({
      isFragmentElement: (node) => this.isFragmentElement(node),
      createTemplateExpression: (node, allocator, statements) =>
        this.templateLowerer.createTemplateExpression(node, allocator, statements),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createComponentCall: (node, allocator) =>
        this.componentLowerer.createCall(node, allocator),
      createElement: (node, allocator) => this.createElement(node, allocator),
      getTextHelper: () => this.getRuntimeHelper("$text"),
      isForExpression: (expression) => this.isForExpression(expression),
      isIfExpression: (expression) => this.isIfExpression(expression),
      isNodesExpression: (expression) => this.isNodesExpression(expression),
      createDynamicExpression: (expression) => this.createDynamicExpression(expression),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });

    this.moduleLowerer = new ModuleLowerer({
      program: this.program,
      templateStatements: this.templateStatements,
      prepareNamedMapCallbacks: () => this.keyedListLowerer.prepareNamedMapCallbacks(),
      transformTopLevelStatement: (statement) =>
        this.statementLowerer.transformTopLevelStatement(statement),
      injectRuntimeImports: () => this.runtimeImportRegistry.injectImports(),
    });
  }

  private throwLocatedError(node: Node | null | undefined, message: string): never {
    const position = node?.loc?.start;
    const location = position
      ? `${this.filename}:${position.line}:${position.column + 1}`
      : this.filename;
    throw new Error(`[Vynn compiler] ${location}: ${message}`);
  }

  private getJSXIdentifierName(name: Node): string {
    try {
      return getJSXIdentifierNameFromAST(name);
    } catch (error) {
      this.throwLocatedError(
        name,
        error instanceof Error ? error.message : "Unsupported JSX tag name.",
      );
    }
  }

  private isFragmentElement(node: Node): boolean {
    return (
      isJSXElement(node) &&
      isJSXIdentifier(node.openingElement.name) &&
      this.fragmentComponentNames.has(node.openingElement.name.name)
    );
  }

  private generateUidIdentifier(hint: string, prefix = "_"): NodeOfType<"Identifier"> {
    const cleanHint = hint.replace(/^\$+/, "").replace(/[^A-Za-z0-9_$]/g, "") || "ref";
    const base = `${prefix}${cleanHint}`;
    let name = base;
    let suffix = 1;
    while (this.usedNames.has(name)) name = `${base}${suffix++}`;
    this.usedNames.add(name);
    return identifier(name);
  }

  private createIdentifierAllocator(): IdentifierAllocator {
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

  private getRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier"> {
    return this.runtimeImportRegistry.getRuntimeHelper(name);
  }

  transformProgram(): void {
    this.moduleLowerer.transformProgram();
  }

  private transformForCallbackItemParameter(
    parameters: Node[],
    body: NodeOfType<"BlockStatement">,
  ): NodeOfType<"BlockStatement">;
  private transformForCallbackItemParameter(parameters: Node[], body: Node): Node;
  private transformForCallbackItemParameter(parameters: Node[], body: Node): Node {
    return this.keyedListLowerer.transformForCallbackItemParameter(parameters, body);
  }

  private withForCallback<T>(parameters: Node[], callback: () => T, keyed = false): T {
    return this.keyedListLowerer.withForCallback(parameters, callback, keyed);
  }

  private withShadowedForIndices<T>(parameters: Node[], callback: () => T): T {
    return this.keyedListLowerer.withShadowedForIndices(parameters, callback);
  }

  private transformForItemReference(expression: ExpressionNode): ExpressionNode {
    return this.keyedListLowerer.transformForItemReference(expression);
  }

  private transformForIndexReference(expression: ExpressionNode): ExpressionNode {
    return this.keyedListLowerer.transformForIndexReference(expression);
  }

  private containsJSX(node: Node | null | undefined): boolean {
    return this.keyedListLowerer.containsJSX(node);
  }

  private isJSXMapExpression(expression: Node): boolean {
    return this.keyedListLowerer.isJSXMapExpression(expression);
  }

  private createArrayIdentityFor(array: ExpressionNode): ExpressionNode {
    return this.keyedListLowerer.createArrayIdentityFor(array);
  }

  private createMapFor(
    expression: NodeOfType<"CallExpression">,
    allocator: IdentifierAllocator,
  ): ExpressionNode {
    return this.keyedListLowerer.createMapFor(expression, allocator);
  }


  /**
   * Arrays use iterator-based destructuring, so only object patterns are
   * lowered to property access. Unsupported patterns stay native as a whole.
   */
  private isTypeOnlyPropRewriteKey(key: string): boolean {
    return this.componentPropsLowerer.isTypeOnlyPropRewriteKey(key);
  }

  private isForExpression(expression: Node): boolean {
    return this.controlFlowLowerer.isForExpression(expression);
  }

  private isIfExpression(expression: Node): boolean {
    return this.controlFlowLowerer.isIfExpression(expression);
  }

  private isNodesExpression(expression: Node): boolean {
    return this.controlFlowLowerer.isNodesExpression(expression);
  }

  private transformStatementContextExpression(
    expression: ExpressionNode,
    allocator: IdentifierAllocator,
    statements: Node[],
    dynamicExpressions = false,
  ): ExpressionNode {
    if (isJSXElement(expression)) {
      if (this.isFragmentElement(expression)) {
        return this.createFragmentInStatements(expression, allocator, statements, dynamicExpressions);
      }
      if (isComponentElement(expression)) return this.componentLowerer.createCall(expression, allocator);

      const tagName = this.getJSXIdentifierName(expression.openingElement.name);
      const hoistedHead = this.documentHeadLowerer.isHoistableHeadElement(expression, tagName);

      if (!hoistedHead) {
        const template = this.createTemplateExpression(expression, allocator, statements);
        if (template) return template;
      }

      const element = this.createElementStatements(expression, statements, allocator);
      return hoistedHead ? arrayExpression([]) : element;
    }
    if (isJSXFragment(expression)) {
      return this.createFragmentInStatements(expression, allocator, statements, dynamicExpressions);
    }
    return this.expressionLowerer.transform(expression, allocator);
  }

  private createFragmentInStatements(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: IdentifierAllocator,
    statements: Node[],
    dynamicExpressions = false,
  ): ExpressionNode {
    return this.fragmentLowerer.createFragmentInStatements(
      fragment,
      allocator,
      statements,
      dynamicExpressions,
    );
  }

  private createNestedFragment(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: IdentifierAllocator,
    dynamicExpressions = false,
  ): ExpressionNode {
    return this.fragmentLowerer.createNestedFragment(fragment, allocator, dynamicExpressions);
  }

  /**
   * Creates a shared static template factory and emits semantic child/sibling
   * navigation for each dynamic binding. The factory receives no render or bind
   * callback; it only creates the template's static node tree.
   *
   * Component returns can emit setup statements beside the return. Expression
   * contexts use a small IIFE to keep the generated references instance-local.
   */
  private createTemplateExpression(
    node: NodeOfType<"JSXElement"> | NodeOfType<"JSXFragment">,
    allocator: IdentifierAllocator,
    outerStatements?: Node[],
  ): ExpressionNode | null {
    return this.templateLowerer.createTemplateExpression(node, allocator, outerStatements);
  }

  private createElement(
    node: NodeOfType<"JSXElement">,
    allocator: IdentifierAllocator,
    outerStatements?: Node[],
  ): ExpressionNode {
    if (this.isFragmentElement(node)) {
      const statements = outerStatements ?? [];
      const fragment = this.createFragmentInStatements(node, allocator, statements);
      if (outerStatements || statements.length === 0) return fragment;

      statements.push(returnStatement(fragment));
      return inheritSourceLocation(
        callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
        node,
      );
    }

    if (this.documentHeadLowerer.isHeadGroupElement(node)) {
      return inheritSourceLocation(this.documentHeadLowerer.createHeadGroupExpression(node, allocator), node);
    }

    // When the caller already owns a statement list, emit template setup into
    // that scope instead of creating an expression-level IIFE.
    const templateStatements = outerStatements ?? [];
    const template = this.createTemplateExpression(node, allocator, templateStatements);

    if (template) {
      if (outerStatements) return template;
      if (templateStatements.length === 0) return template;

      templateStatements.push(returnStatement(template));
      return inheritSourceLocation(
        callExpression(arrowFunctionExpression([], blockStatement(templateStatements)), []),
        node,
      );
    }

    const statements = outerStatements ?? [];
    const tagName = this.getJSXIdentifierName(node.openingElement.name);
    const hoistedHead = this.documentHeadLowerer.isHoistableHeadElement(node, tagName);
    const elementId = this.createElementStatements(node, statements, allocator);

    if (outerStatements) return hoistedHead ? arrayExpression([]) : elementId;

    statements.push(returnStatement(hoistedHead ? arrayExpression([]) : elementId));
    return inheritSourceLocation(
      callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
      node,
    );
  }

  private createElementStatements(
    node: NodeOfType<"JSXElement">,
    statements: Node[],
    allocator: IdentifierAllocator,
  ): NodeOfType<"Identifier"> {
    return this.hostElementLowerer.createElementStatements(node, statements, allocator);
  }

  private createDynamicExpression(expression: ExpressionNode): ExpressionNode {
    return this.controlFlowLowerer.createDynamicExpression(expression);
  }

  private createRenderableDynamicExpression(expression: ExpressionNode): ExpressionNode {
    return this.controlFlowLowerer.createRenderableDynamicExpression(expression);
  }

  private createIfExpression(
    test: ExpressionNode,
    consequent: ExpressionNode,
    alternate: ExpressionNode | null = null,
    consequentSource: ExpressionNode = consequent,
    alternateSource: ExpressionNode = alternate ?? voidZero(),
  ): ExpressionNode {
    return this.controlFlowLowerer.createIfExpression(
      test,
      consequent,
      alternate,
      consequentSource,
      alternateSource,
    );
  }

  private transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: IdentifierAllocator,
  ): NodeOfType<"BlockStatement"> {
    return this.statementLowerer.transformBlockStatement(block, allocator);
  }

  private createRef(elementId: Node, expression: Node): Node[] {
    return this.hostElementLowerer.createRef(elementId, expression);
  }

  private createSpreadAttribute(elementId: Node, expression: Node): Node {
    return this.hostElementLowerer.createSpreadAttribute(elementId, expression);
  }

  private createAttribute(elementId: Node, name: string, expression: Node): Node {
    return this.hostElementLowerer.createAttribute(elementId, name, expression);
  }

  private createEvent(elementId: Node, event: string, expression: Node, capture = false): Node {
    return this.hostElementLowerer.createEvent(elementId, event, expression, capture);
  }

  private createInsert(elementId: Node, expression: Node, slotId?: string): Node {
    return this.hostElementLowerer.createInsert(elementId, expression, slotId);
  }

  private getEventAttribute(name: string): { name: string; capture: boolean } | null {
    return this.hostElementLowerer.getEventAttribute(name);
  }
}
