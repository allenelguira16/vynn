/**
 * Build-tool-independent Vynn JSX compiler powered by Oxc and esrap.
 *
 * The compiler parses source, lowers Vynn JSX semantics, and prints the
 * transformed module. Build tools should integrate this package through
 * their own adapters.
 */

import { print } from "esrap";
import tsx from "esrap/languages/tsx";
import { parseSync } from "oxc-parser";

import type { Node, NodeOfType } from "./ast.ts";

import { NamedMapCallbackLowerer } from "./compiler/named-map-callback-lowerer.ts";
import { TemplateSerializer } from "./compiler/template-serializer.ts";
import { TemplateLowerer } from "./compiler/template-lowerer.ts";
import { HostElementLowerer } from "./compiler/host-element-lowerer.ts";
import { ExpressionLowerer } from "./compiler/expression-lowerer.ts";
import { StatementLowerer } from "./compiler/statement-lowerer.ts";
import { ComponentLowerer } from "./compiler/component-lowerer.ts";
import { ListLowerer } from "./compiler/list-lowerer.ts";
import { ModuleLowerer } from "./compiler/module-lowerer.ts";
import { BindingAnalyzer } from "./compiler/binding-analyzer.ts";
import { JSXAnalyzer } from "./compiler/jsx-analyzer.ts";
import { ElementLowerer } from "./compiler/element-lowerer.ts";
import { NameAllocator } from "./compiler/name-allocator.ts";
import { RuntimeImportManager } from "./compiler/runtime-import-manager.ts";
import { FragmentLowerer } from "./compiler/fragment-lowerer.ts";
import { ComponentPropsLowerer } from "./compiler/component-props-lowerer.ts";
import { ComponentPropReferenceRewriter } from "./compiler/component-prop-reference-rewriter.ts";
import {
  addSourceLocations,
  createPositionLookup,
  inferLang,
  isComponentFunctionDeclaration,
  isComponentName,
  isType,
  programContainsJSX,
  setNodeProperty,
} from "./ast.ts";

export type VynnCompilerOptions = {
  /** Override parser language. Usually inferred from the file extension. */
  lang?: "js" | "jsx" | "ts" | "tsx";
  /** Source module type; Vynn modules are normally ESM. */
  sourceType?: "module" | "script" | "unambiguous";
  /** Set false to preserve JSX-producing Array#map calls as native .map inside a reactive region. Defaults to true. */
  useFor?: boolean;
  /** Export only companions requested by consumers. Undefined preserves standalone compiler behavior. */
  forCompanionExports?: string[];
};

export type VynnSourceMap = {
  version: number;
  file?: string;
  sourceRoot?: string;
  sources: string[];
  sourcesContent?: Array<string | null>;
  names: string[];
  mappings: string;
  [key: string]: unknown;
};

export type VynnTransformResult = {
  code: string;
  map: VynnSourceMap | null;
  companionImports: Array<{ source: string; importedName: string }>;
};

/** Transform source and return the generated code. */
export function transformVynnOxc(
  source: string,
  filename = "module.tsx",
  options: VynnCompilerOptions = {},
): string {
  return transformVynnOxcWithMap(source, filename, options).code;
}

/**
 * Analyze direct imported map callbacks without running JSX lowering.
 * Build integrations use this before module transforms to coordinate companion exports.
 */
export function analyzeVynnCompanionImports(
  source: string,
  filename = "module.tsx",
  options: VynnCompilerOptions = {},
): Array<{ source: string; importedName: string }> {
  const lang = options.lang ?? inferLang(filename);
  const parsed = parseSync(filename, source, {
    lang,
    sourceType: options.sourceType ?? "module",
    astType: "ts",
    preserveParens: false,
    showSemanticErrors: false,
  });

  const fatal = parsed.errors.filter((error) => error.severity === "Error");
  if (fatal.length > 0) {
    const positionAt = createPositionLookup(source);
    const messages = fatal
      .map((error) => {
        const label = error.labels[0];
        if (!label) return error.message;
        const position = positionAt(label.start);
        const labelMessage = label.message ? ` (${label.message})` : "";
        return `${position.line}:${position.column + 1}: ${error.message}${labelMessage}`;
      })
      .join("\n");
    throw new Error(`Oxc failed to parse ${filename}:\n${messages}`);
  }

  const program = parsed.program as unknown as Node;
  if (!isType(program, "Program") || !programContainsJSX(program)) return [];
  addSourceLocations(program, source);
  return new TransformState(program, filename, options).analyzeCompanionImports();
}

/** Transform source and return the generated code and source map. */
export function transformVynnOxcWithMap(
  source: string,
  filename = "module.tsx",
  options: VynnCompilerOptions = {},
): VynnTransformResult {
  return compileVynnOxc(source, filename, options);
}

function compileVynnOxc(
  source: string,
  filename: string,
  options: VynnCompilerOptions = {},
): VynnTransformResult {
  const lang = options.lang ?? inferLang(filename);
  const parsed = parseSync(filename, source, {
    lang,
    sourceType: options.sourceType ?? "module",
    astType: "ts",
    preserveParens: false,
    showSemanticErrors: false,
  });

  const fatal = parsed.errors.filter((error) => error.severity === "Error");
  if (fatal.length > 0) {
    const positionAt = createPositionLookup(source);
    const messages = fatal
      .map((error) => {
        const label = error.labels[0];
        if (!label) return error.message;

        const position = positionAt(label.start);
        const labelMessage = label.message ? ` (${label.message})` : "";
        return `${position.line}:${position.column + 1}: ${error.message}${labelMessage}`;
      })
      .join("\n");

    throw new Error(`Oxc failed to parse ${filename}:\n${messages}`);
  }

  // Oxc's public native AST types differ from the ESTree-shaped result
  // consumed by this transformer. Keep the bridge explicit and typed.
  const program = parsed.program as unknown as Node;
  if (!isType(program, "Program")) {
    throw new Error(`Oxc returned an invalid program for ${filename}.`);
  }
  if (!programContainsJSX(program)) return { code: source, map: null, companionImports: [] };
  addSourceLocations(program, source);
  const state = new TransformState(program, filename, options);
  state.transformProgram();

  // Oxc exposes comment spans as offsets. esrap accepts ESTree-style comment
  // locations, so convert them before printing to keep ordinary JS/TS comments.
  const positionAt = createPositionLookup(source);
  const comments = parsed.comments.map((comment) => ({
    type: comment.type,
    value: comment.value,
    loc: {
      start: positionAt(comment.start),
      end: positionAt(comment.end),
    },
  }));
  const output = print(
    program,
    tsx({
      comments,
      getLeadingComments: (node) =>
        state.isPureTemplateCall(node)
          ? [{ type: "Block", value: " @__PURE__ " }]
          : undefined,
    }),
    {
      sourceMapSource: filename,
      sourceMapContent: source,
    },
  );
  // esrap currently exposes its generated map as `unknown`. The generated
  // object follows the standard source-map shape consumed by build tools.
  const map = output.map as VynnSourceMap | undefined;
  return {
    code: output.code,
    map: map ?? null,
    companionImports: state.getCompanionImports(),
  };
}

class TransformState {
  private readonly program: NodeOfType<"Program">;
  private readonly nameAllocator: NameAllocator;
  private readonly runtimeImportManager: RuntimeImportManager;
  private readonly filename: string;
  private readonly useFor: boolean;
  private readonly templateStatements: Node[] = [];
  private readonly templateFactories = new Map<string, NodeOfType<"Identifier">>();
  private readonly pureTemplateCalls = new WeakSet<object>();
  private readonly generatedForExpressions = new WeakSet<object>();
  private readonly generatedIfExpressions = new WeakSet<object>();
  private readonly generatedForIndexReferences = new WeakSet<object>();
  private readonly generatedForItemReferences = new WeakSet<object>();
  private readonly namedMapCallbacks = new WeakMap<object, Node>();
  private readonly namedMapCallbackKeys = new WeakMap<object, Node>();
  private readonly namedMapCallbackSources = new WeakMap<object, Node>();
  private readonly companionImports = new Map<string, Set<string>>();
  /** Function nodes cloned specifically for a named Vynn list callback. */
  private readonly specializedForCallbacks = new WeakSet<object>();
  private readonly namedMapCallbackLowerer: NamedMapCallbackLowerer;
  private readonly componentPropsLowerer: ComponentPropsLowerer;
  private readonly componentPropReferenceRewriter: ComponentPropReferenceRewriter;
  private readonly templateSerializer: TemplateSerializer;
  private readonly templateLowerer: TemplateLowerer;
  private readonly hostElementLowerer: HostElementLowerer;
  private readonly expressionLowerer: ExpressionLowerer;
  private readonly statementLowerer: StatementLowerer;
  private readonly componentLowerer: ComponentLowerer;
  private readonly listLowerer: ListLowerer;
  private readonly moduleLowerer: ModuleLowerer;
  private readonly bindingAnalyzer: BindingAnalyzer;
  private readonly jsxAnalyzer: JSXAnalyzer;
  private readonly elementLowerer: ElementLowerer;
  private readonly fragmentLowerer: FragmentLowerer;

  constructor(program: NodeOfType<"Program">, filename: string, options: VynnCompilerOptions = {}) {
    this.program = program;
    this.filename = filename;
    this.useFor = options.useFor !== false;
    this.bindingAnalyzer = new BindingAnalyzer();
    this.jsxAnalyzer = new JSXAnalyzer({
      namedMapCallbacks: this.namedMapCallbacks,
      isTypeOnlyPropRewriteKey: (key) => this.bindingAnalyzer.isTypeOnlyPropRewriteKey(key),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.nameAllocator = new NameAllocator(program);
    this.runtimeImportManager = new RuntimeImportManager(
      program,
      (hint, prefix) => this.nameAllocator.generateUidIdentifier(hint, prefix),
    );
    this.jsxAnalyzer.collectSvgDescendants(program, false);
    this.jsxAnalyzer.collectJSXKeyAttributes(program);
    this.hostElementLowerer = new HostElementLowerer({
      templateStatements: this.templateStatements,
      templateFactories: this.templateFactories,
      jsxKeyAttributes: this.jsxAnalyzer.jsxKeyAttributes,
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      getJSXIdentifierName: (name) => this.jsxAnalyzer.getJSXIdentifierName(name),
      transformEmbeddedExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createComponentCall: (node, allocator) => this.elementLowerer.createComponentCall(node, allocator),
      createElement: (node, allocator) => this.elementLowerer.createElement(node, allocator),
      transformFragment: (fragment, allocator, dynamicExpressions) =>
        this.fragmentLowerer.transform(fragment, allocator, dynamicExpressions),
      isForExpression: (expression) => this.runtimeImportManager.isForExpression(expression),
      isIfExpression: (expression) => this.runtimeImportManager.isIfExpression(expression),
      isRegionExpression: (expression) => this.runtimeImportManager.isRegionExpression(expression),
    });
    this.templateSerializer = new TemplateSerializer({
      jsxKeyAttributes: this.jsxAnalyzer.jsxKeyAttributes,
      svgDescendants: this.jsxAnalyzer.svgDescendants,
      getJSXIdentifierName: (name) => this.jsxAnalyzer.getJSXIdentifierName(name),
      getEventAttribute: (name) => this.hostElementLowerer.getEventAttribute(name),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.templateLowerer = new TemplateLowerer({
      serializer: this.templateSerializer,
      templateStatements: this.templateStatements,
      templateFactories: this.templateFactories,
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      markPureTemplateCall: (expression) => {
        this.pureTemplateCalls.add(expression);
      },
      transformEmbeddedExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      createComponentCall: (node, allocator) => this.elementLowerer.createComponentCall(node, allocator),
      createElement: (node, allocator) => this.elementLowerer.createElement(node, allocator),
      createInsert: (elementId, expression, slotId) =>
        this.hostElementLowerer.createInsert(elementId, expression, slotId),
      createSpreadAttribute: (elementId, expression) =>
        this.hostElementLowerer.createSpreadAttribute(elementId, expression),
      createRef: (elementId, expression) => this.hostElementLowerer.createRef(elementId, expression),
      getEventAttribute: (name) => this.hostElementLowerer.getEventAttribute(name),
      createEvent: (elementId, event, expression, capture) =>
        this.hostElementLowerer.createEvent(elementId, event, expression, capture),
      createAttribute: (elementId, name, expression) =>
        this.hostElementLowerer.createAttribute(elementId, name, expression),
    });
    this.fragmentLowerer = new FragmentLowerer({
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      createComponentCall: (node, allocator) => this.elementLowerer.createComponentCall(node, allocator),
      createElement: (node, allocator) => this.elementLowerer.createElement(node, allocator),
      transformEmbeddedExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      isForExpression: (expression) => this.runtimeImportManager.isForExpression(expression),
      isIfExpression: (expression) => this.runtimeImportManager.isIfExpression(expression),
      isRegionExpression: (expression) => this.runtimeImportManager.isRegionExpression(expression),
      createDynamicExpression: (expression) => this.expressionLowerer.createDynamicExpression(expression),
    });
    this.statementLowerer = new StatementLowerer({
      filename: this.filename,
      createIdentifierAllocator: () => this.nameAllocator.createIdentifierAllocator(),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      transformExpression: (expression, allocator) => this.expressionLowerer.transform(expression, allocator),
      transformStatementContextExpression: (expression, allocator, statements, dynamicExpressions) =>
        this.elementLowerer.transformStatementContextExpression(expression, allocator, statements, dynamicExpressions),
      transformComponentVariable: (declaration) => this.componentLowerer.transformComponentVariable(declaration),
      transformComponentDeclaration: (node) => this.componentLowerer.transformComponentDeclaration(node),
      specializedForCallbacks: this.specializedForCallbacks,
      withForCallback: (parameters, callback) => this.listLowerer.withForCallback(parameters, callback),
      transformForCallbackItemParameter: (parameters, body) => this.listLowerer.transformForCallbackItemParameter(parameters, body),
      isTypeOnlyPropRewriteKey: (key) => this.bindingAnalyzer.isTypeOnlyPropRewriteKey(key),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.expressionLowerer = new ExpressionLowerer({
      useFor: this.useFor,
      generatedForExpressions: this.generatedForExpressions,
      generatedIfExpressions: this.generatedIfExpressions,
      generatedForIndexReferences: this.generatedForIndexReferences,
      generatedForItemReferences: this.generatedForItemReferences,
      specializedForCallbacks: this.specializedForCallbacks,
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      transformForItemReference: (expression) => this.listLowerer.transformForItemReference(expression),
      transformForIndexReference: (expression) => this.listLowerer.transformForIndexReference(expression),
      isJSXMapExpression: (expression) => this.jsxAnalyzer.isJSXMapExpression(expression),
      createMapFor: (expression, allocator) => this.listLowerer.createMapFor(expression, allocator),
      containsJSX: (node) => this.jsxAnalyzer.containsJSX(node),
      createArrayIdentityFor: (array) => this.listLowerer.createArrayIdentityFor(array),
      createComponentCall: (node, allocator) => this.elementLowerer.createComponentCall(node, allocator),
      createElement: (node, allocator) => this.elementLowerer.createElement(node, allocator),
      transformFragment: (fragment, allocator, dynamicExpressions) =>
        this.fragmentLowerer.transform(fragment, allocator, dynamicExpressions),
      isForExpression: (expression) => this.runtimeImportManager.isForExpression(expression),
      isIfExpression: (expression) => this.runtimeImportManager.isIfExpression(expression),
      isRegionExpression: (expression) => this.runtimeImportManager.isRegionExpression(expression),
      transformForCallbackItemParameter: (parameters, body) =>
        this.listLowerer.transformForCallbackItemParameter(parameters, body),
      transformBlockStatement: (block, allocator) => this.statementLowerer.transformBlockStatement(block, allocator),
      withForCallback: (parameters, callback) =>
        this.listLowerer.withForCallback(parameters, callback),
      withShadowedForIndices: (parameters, callback) =>
        this.listLowerer.withShadowedForIndices(parameters, callback),
      isTypeOnlyPropRewriteKey: (key) => this.bindingAnalyzer.isTypeOnlyPropRewriteKey(key),
    });
    this.namedMapCallbackLowerer = new NamedMapCallbackLowerer({
      program: this.program,
      useFor: this.useFor,
      jsxKeyAttributes: this.jsxAnalyzer.jsxKeyAttributes,
      specializedForCallbacks: this.specializedForCallbacks,
      namedMapCallbacks: this.namedMapCallbacks,
      namedMapCallbackKeys: this.namedMapCallbackKeys,
      namedMapCallbackSources: this.namedMapCallbackSources,
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
      collectBindingNames: (node) => this.bindingAnalyzer.collectBindingNames(node),
      containsJSXInReturns: (node) => this.jsxAnalyzer.containsJSXInReturns(node),
      containsJSX: (node) => this.jsxAnalyzer.containsJSX(node),
      isSupportedForItemParameter: (parameter) => this.listLowerer.isSupportedForItemParameter(parameter),
      getMapCallbackKey: (callback) => this.listLowerer.getMapCallbackKey(callback),
      createMapKeySelector: (callback, expression) => this.listLowerer.createMapKeySelector(callback, expression),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      requestedCompanionExports:
        options.forCompanionExports === undefined ? undefined : new Set(options.forCompanionExports),
      companionImports: this.companionImports,
    });
    this.componentPropReferenceRewriter = new ComponentPropReferenceRewriter({
      collectBindingNames: (node, names) => this.bindingAnalyzer.collectBindingNames(node, names),
      collectDirectBlockBindings: (block, names) => this.bindingAnalyzer.collectDirectBlockBindings(block, names),
      collectSwitchBindings: (statement, names) => this.bindingAnalyzer.collectSwitchBindings(statement, names),
      collectFunctionVarBindings: (node, names) => this.bindingAnalyzer.collectFunctionVarBindings(node, names),
      isTypeOnlyPropRewriteKey: (key) => this.bindingAnalyzer.isTypeOnlyPropRewriteKey(key),
    });
    this.componentPropsLowerer = new ComponentPropsLowerer({
      usedNames: this.nameAllocator.usedNames,
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      collectBindingNames: (node, names) => this.bindingAnalyzer.collectBindingNames(node, names),
      collectDirectBlockBindings: (block, names) => this.bindingAnalyzer.collectDirectBlockBindings(block, names),
      collectFunctionVarBindings: (node, names) => this.bindingAnalyzer.collectFunctionVarBindings(node, names),
      collectWritableComponentPropReferences: (node, names, writes, shadowed) =>
        this.componentPropReferenceRewriter.collectWritableComponentPropReferences(node, names, writes, shadowed),
      rewriteComponentPropReferences: (node, replacements, shadowed) =>
        this.componentPropReferenceRewriter.rewriteComponentPropReferences(node, replacements, shadowed),
    });
    this.listLowerer = new ListLowerer({
      componentPropsLowerer: this.componentPropsLowerer,
      generatedForExpressions: this.generatedForExpressions,
      generatedForIndexReferences: this.generatedForIndexReferences,
      generatedForItemReferences: this.generatedForItemReferences,
      jsxKeyAttributes: this.jsxAnalyzer.jsxKeyAttributes,
      specializedForCallbacks: this.specializedForCallbacks,
      namedMapCallbacks: this.namedMapCallbacks,
      namedMapCallbackKeys: this.namedMapCallbackKeys,
      namedMapCallbackSources: this.namedMapCallbackSources,
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      collectBindingNames: (node, names) => this.bindingAnalyzer.collectBindingNames(node, names),
      transformExpression: (expression, allocator) =>
        this.expressionLowerer.transform(expression, allocator),
      transformBlockStatement: (block, allocator) =>
        this.statementLowerer.transformBlockStatement(block, allocator),
      getEventAttribute: (name) => this.hostElementLowerer.getEventAttribute(name),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.componentLowerer = new ComponentLowerer({
      filename: this.filename,
      componentPropsLowerer: this.componentPropsLowerer,
      jsxKeyAttributes: this.jsxAnalyzer.jsxKeyAttributes,
      createIdentifierAllocator: () => this.nameAllocator.createIdentifierAllocator(),
      generateUidIdentifier: (hint) => this.nameAllocator.generateUidIdentifier(hint),
      getRuntimeHelper: (name) => this.runtimeImportManager.getRuntimeHelper(name),
      transformComponentBody: (body, allocator) => this.statementLowerer.transformBlockStatement(body, allocator),
      transformStatementContextExpression: (expression, allocator, statements, dynamicExpressions) =>
        this.elementLowerer.transformStatementContextExpression(expression, allocator, statements, dynamicExpressions),
      transformExpression: (expression, allocator) => this.expressionLowerer.transform(expression, allocator),
      createElement: (node, allocator, outerStatements) => this.elementLowerer.createElement(node, allocator, outerStatements),
      transformFragment: (fragment, allocator, dynamicExpressions) =>
        this.fragmentLowerer.transform(fragment, allocator, dynamicExpressions),
      isForExpression: (expression) => this.runtimeImportManager.isForExpression(expression),
      isIfExpression: (expression) => this.runtimeImportManager.isIfExpression(expression),
      isRegionExpression: (expression) => this.runtimeImportManager.isRegionExpression(expression),
      createDynamicExpression: (expression) => this.expressionLowerer.createDynamicExpression(expression),
      throwLocatedError: (node, message) => this.throwLocatedError(node, message),
    });
    this.moduleLowerer = new ModuleLowerer({
      createIdentifierAllocator: () => this.nameAllocator.createIdentifierAllocator(),
      transformExpression: (expression, allocator) => this.expressionLowerer.transform(expression, allocator),
      transformStatement: (statement, allocator) => this.statementLowerer.transformStatement(statement, allocator),
      transformBlockStatement: (block, allocator) => this.statementLowerer.transformBlockStatement(block, allocator),
      assertJSXInitializerIsLazy: (declaration) => this.statementLowerer.assertJSXInitializerIsLazy(declaration),
      transformComponentDeclaration: (node) => this.componentLowerer.transformComponentDeclaration(node),
      createComponentFunction: (name, params, body, generator, async, source) =>
        this.componentLowerer.createComponentFunction(name, params, body, generator, async, source),
      transformComponentVariable: (declaration) => this.componentLowerer.transformComponentVariable(declaration),
      isComponentFunctionDeclaration,
      isComponentName,
      specializedForCallbacks: this.specializedForCallbacks,
      withForCallback: (parameters, callback) => this.listLowerer.withForCallback(parameters, callback),
      transformForCallbackItemParameter: (parameters, body) =>
        this.listLowerer.transformForCallbackItemParameter(parameters, body),
      collectBindingNames: (node, names) => this.bindingAnalyzer.collectBindingNames(node, names),
    });
    this.elementLowerer = new ElementLowerer({
      createComponentCall: (node, allocator) => this.componentLowerer.createComponentCall(node, allocator),
      lowerTemplate: (node, allocator, outerStatements) =>
        this.templateLowerer.lower(node, allocator, outerStatements),
      createElementStatements: (node, statements, allocator) =>
        this.hostElementLowerer.createElementStatements(node, statements, allocator),
      transformFragment: (fragment, allocator, dynamicExpressions) =>
        this.fragmentLowerer.transform(fragment, allocator, dynamicExpressions),
      transformExpression: (expression, allocator) => this.expressionLowerer.transform(expression, allocator),
    });

  }

  isPureTemplateCall(node: object): boolean {
    return this.pureTemplateCalls.has(node);
  }

  private throwLocatedError(node: Node | null | undefined, message: string): never {
    const position = node?.loc?.start;
    const location = position
      ? `${this.filename}:${position.line}:${position.column + 1}`
      : this.filename;
    throw new Error(`[Vynn compiler] ${location}: ${message}`);
  }

  analyzeCompanionImports(): Array<{ source: string; importedName: string }> {
    this.namedMapCallbackLowerer.prepare();
    return this.getCompanionImports();
  }

  getCompanionImports(): Array<{ source: string; importedName: string }> {
    return [...this.companionImports].flatMap(([source, names]) =>
      [...names].map((importedName) => ({ source, importedName })),
    );
  }

  transformProgram(): void {
    // Resolve named JSX-producing map callbacks before lowering mutates the AST.
    this.namedMapCallbackLowerer.prepare();

    const transformedBody = this.program.body.flatMap((statement) => {
      const transformed = this.moduleLowerer.transformTopLevelStatement(statement);
      return Array.isArray(transformed) ? transformed : [transformed];
    });

    // Initialize module-scoped template factories before user code can invoke
    // components during module evaluation.
    setNodeProperty(this.program, "body", [
      ...this.templateStatements,
      ...transformedBody,
    ]);
    this.runtimeImportManager.injectRuntimeImports();
  }


}
