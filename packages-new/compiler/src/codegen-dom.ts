import { parseSync } from "oxc-parser";
import type {
  AttributeIR,
  ComponentNodeIR,
  ExpressionIR,
  RenderNodeIR,
  RenderProgramIR
} from "./ir.js";

export interface DOMCodegenOptions {
  readonly functionName?: string;
  readonly parameters?: readonly string[];
  readonly runtimeIdentifier?: string;
  readonly runtimeModule?: string;
  readonly templatePrefix?: string;
  readonly variablePrefix?: string;
}

export interface DOMExpressionOptions {
  readonly runtimeIdentifier?: string;
  readonly templatePrefix?: string;
  readonly variablePrefix?: string;
}

export interface DOMExpressionResult {
  readonly expression: string;
  readonly templateDeclarations: readonly string[];
}

type AstNode = Record<string, unknown>;
type LoopScope = ReadonlyMap<string, string>;

function asNode(value: unknown): AstNode | undefined {
  return typeof value === "object" && value !== null ? value as AstNode : undefined;
}

function addPatternNames(pattern: unknown, names: Set<string>): void {
  const node = asNode(pattern);
  if (!node) return;

  if (node.type === "Identifier" && typeof node.name === "string") {
    names.add(node.name);
    return;
  }

  if (node.type === "RestElement" || node.type === "AssignmentPattern") {
    addPatternNames(node.argument ?? node.left, names);
    return;
  }

  if (node.type === "ArrayPattern" && Array.isArray(node.elements)) {
    for (const element of node.elements) addPatternNames(element, names);
    return;
  }

  if (node.type === "ObjectPattern" && Array.isArray(node.properties)) {
    for (const property of node.properties) {
      const entry = asNode(property);
      if (entry?.type === "RestElement") addPatternNames(entry.argument, names);
      else addPatternNames(entry?.value, names);
    }
  }
}

function statementList(value: unknown): unknown[] {
  const node = asNode(value);
  return Array.isArray(node?.body) ? node.body : [];
}

/** Collect declarations that belong directly to a lexical block. */
function collectBlockBindings(block: unknown): Set<string> {
  const names = new Set<string>();

  const addStatement = (statement: unknown): void => {
    const node = asNode(statement);
    if (!node) return;

    if (node.type === "VariableDeclaration" && node.kind !== "var") {
      for (const declaration of Array.isArray(node.declarations) ? node.declarations : []) {
        addPatternNames(asNode(declaration)?.id, names);
      }
    } else if (
      (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") &&
      asNode(node.id)?.type === "Identifier"
    ) {
      addPatternNames(node.id, names);
    }
  };

  const node = asNode(block);
  if (!node) return names;

  if (node.type === "BlockStatement" || node.type === "Program") {
    for (const statement of statementList(node)) addStatement(statement);
  } else if (node.type === "SwitchStatement") {
    for (const item of Array.isArray(node.cases) ? node.cases : []) {
      const switchCase = asNode(item);
      for (const statement of Array.isArray(switchCase?.consequent) ? switchCase.consequent : []) {
        addStatement(statement);
      }
    }
  } else if (
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement"
  ) {
    const declaration = asNode(node.type === "ForStatement" ? node.init : node.left);
    if (declaration?.type === "VariableDeclaration" && declaration.kind !== "var") {
      for (const item of Array.isArray(declaration.declarations) ? declaration.declarations : []) {
        addPatternNames(asNode(item)?.id, names);
      }
    }
  } else if (node.type === "StaticBlock") {
    for (const statement of statementList(node)) addStatement(statement);
  }

  return names;
}

/** Collect var declarations through blocks, but never cross a function/class boundary. */
function collectVarBindings(root: unknown, names: Set<string>): void {
  const visited = new WeakSet<object>();

  const visit = (value: unknown, isRoot = false): void => {
    const node = asNode(value);
    if (!node || visited.has(node)) return;
    visited.add(node);

    if (!isRoot && (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ClassDeclaration" ||
      node.type === "ClassExpression"
    )) return;

    if (node.type === "VariableDeclaration" && node.kind === "var") {
      for (const declaration of Array.isArray(node.declarations) ? node.declarations : []) {
        addPatternNames(asNode(declaration)?.id, names);
      }
    }

    for (const [key, child] of Object.entries(node)) {
      if (
        key === "start" || key === "end" || key === "loc" || key === "range" ||
        key === "comments" || key === "tokens" || key === "parent"
      ) continue;
      if (Array.isArray(child)) {
        for (const entry of child) visit(entry);
      } else if (typeof child === "object" && child !== null) {
        visit(child);
      }
    }
  };

  visit(root, true);
}

function addKnownShadowed(
  shadowed: ReadonlySet<string>,
  names: ReadonlySet<string>,
  scope: LoopScope
): ReadonlySet<string> {
  if (names.size === 0) return shadowed;
  let next: Set<string> | undefined;
  for (const name of names) {
    if (!scope.has(name) || shadowed.has(name)) continue;
    if (!next) next = new Set(shadowed);
    next.add(name);
  }
  return next ?? shadowed;
}

function isReference(
  parent: AstNode | undefined,
  key: string | undefined,
  grandparent: AstNode | undefined
): boolean {
  if (!parent) return true;

  if (
    (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
    key === "property" &&
    parent.computed !== true
  ) return false;

  if (
    (parent.type === "Property" || parent.type === "MethodDefinition") &&
    key === "key" &&
    parent.computed !== true &&
    parent.shorthand !== true
  ) return false;

  if (parent.type === "Property" && key === "value" && parent.shorthand === true) {
    return grandparent?.type !== "ObjectPattern";
  }

  if (
    (parent.type === "VariableDeclarator" && key === "id") ||
    ((parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ArrowFunctionExpression") && key === "params") ||
    ((parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ClassDeclaration" ||
      parent.type === "ClassExpression") && key === "id") ||
    (parent.type === "LabeledStatement" && key === "label") ||
    parent.type === "MetaProperty"
  ) return false;

  return true;
}

/**
 * Convert item/index identifier reads to row Source reads. This pass handles
 * ordinary identifiers, member expressions, object shorthand, and nested
 * function parameters. Full module scope analysis will replace this narrow
 * expression pass as the compiler frontend is completed.
 */
function rewriteLoopExpression(
  source: string,
  scope: LoopScope,
  filename: string
): string {
  if (scope.size === 0) return source;

  const prefix = "const __vynn_expression = (";
  const parsed = parseSync(filename, prefix + source + ");", {
    lang: "tsx",
    sourceType: "module",
    astType: "ts",
    preserveParens: false,
    showSemanticErrors: false
  });

  const errors = parsed.errors.filter(error => error.severity === "Error");
  if (errors.length > 0) {
    throw new SyntaxError(
      "[Vynn compiler] Cannot analyze loop expression in " + filename + ": " +
      errors.map(error => error.message).join("; ")
    );
  }

  const program = asNode(parsed.program);
  const statement = Array.isArray(program?.body) ? asNode(program.body[0]) : undefined;
  const declarator = Array.isArray(statement?.declarations)
    ? asNode(statement.declarations[0])
    : undefined;
  const expressionNode = asNode(declarator?.init);

  if (!expressionNode) {
    throw new SyntaxError("[Vynn compiler] Oxc returned an invalid expression node.");
  }

  const edits: Array<{ start: number; end: number; text: string }> = [];
  const seen = new WeakSet<object>();

  const visit = (
    value: unknown,
    parent?: AstNode,
    key?: string,
    grandparent?: AstNode,
    shadowed: ReadonlySet<string> = new Set()
  ): void => {
    const node = asNode(value);
    if (!node || seen.has(node)) return;
    seen.add(node);

    let localShadowed = shadowed;
    let functionBodyShadowed: ReadonlySet<string> | undefined;
    let classBodyShadowed: ReadonlySet<string> | undefined;

    if (
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration"
    ) {
      const functionNames = new Set<string>();
      addPatternNames(node.id, functionNames);
      for (const parameter of Array.isArray(node.params) ? node.params : []) {
        addPatternNames(parameter, functionNames);
      }
      localShadowed = addKnownShadowed(localShadowed, functionNames, scope);

      // Function-scoped var declarations are visible in the body, but not in
      // default-parameter initializers. Keep those environments separate.
      const functionVars = new Set<string>();
      collectVarBindings(node.body, functionVars);
      functionBodyShadowed = addKnownShadowed(localShadowed, functionVars, scope);
    } else if (node.type === "ClassExpression" || node.type === "ClassDeclaration") {
      const classNames = new Set<string>();
      addPatternNames(node.id, classNames);

      // A named class expression's inner name is scoped to its body. The
      // extends expression is evaluated outside that inner class-name scope.
      classBodyShadowed = addKnownShadowed(localShadowed, classNames, scope);
    }

    if (
      node.type === "BlockStatement" ||
      node.type === "Program" ||
      node.type === "SwitchStatement" ||
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "StaticBlock"
    ) {
      localShadowed = addKnownShadowed(
        localShadowed,
        collectBlockBindings(node),
        scope
      );
    } else if (node.type === "CatchClause") {
      const catchNames = new Set<string>();
      addPatternNames(node.param, catchNames);
      localShadowed = addKnownShadowed(localShadowed, catchNames, scope);
    }

    if (node.type === "Identifier" && typeof node.name === "string") {
      const getter = scope.get(node.name);
      if (
        getter &&
        !localShadowed.has(node.name) &&
        isReference(parent, key, grandparent) &&
        typeof node.start === "number" &&
        typeof node.end === "number"
      ) {
        const shorthand =
          parent?.type === "Property" &&
          key === "value" &&
          parent.shorthand === true &&
          grandparent?.type === "ObjectExpression";

        edits.push({
          start: node.start - prefix.length,
          end: node.end - prefix.length,
          text: shorthand ? node.name + ": " + getter + "()" : getter + "()"
        });
      }
    }

    for (const [childKey, child] of Object.entries(node)) {
      if (
        childKey === "start" ||
        childKey === "end" ||
        childKey === "loc" ||
        childKey === "range" ||
        childKey === "comments" ||
        childKey === "tokens" ||
        childKey === "parent"
      ) continue;

      // The right-hand side of for-in/of is evaluated before the loop's
      // lexical binding is introduced. Keep an outer row variable visible
      // there when the loop declares a same-named local variable.
      const childShadowed =
        functionBodyShadowed && childKey === "body"
          ? functionBodyShadowed
          : classBodyShadowed && childKey === "body"
            ? classBodyShadowed
            : (node.type === "ForInStatement" || node.type === "ForOfStatement") &&
                childKey === "right"
              ? shadowed
              : localShadowed;

      if (Array.isArray(child)) {
        for (const entry of child) visit(entry, node, childKey, parent, childShadowed);
      } else if (typeof child === "object" && child !== null) {
        visit(child, node, childKey, parent, childShadowed);
      }
    }
  };

  visit(expressionNode);
  if (edits.length === 0) return source;
  edits.sort((left, right) => right.start - left.start);

  let output = source;
  for (const edit of edits) {
    if (edit.start < 0 || edit.end > output.length || edit.end < edit.start) continue;
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return output;
}

function emitExpression(
  expression: ExpressionIR,
  scope: LoopScope,
  filename: string,
  emitJSX: (node: RenderNodeIR) => string
): string {
  let code = expression.code;
  for (const embedded of [...(expression.jsx ?? [])].sort((left, right) => right.start - left.start)) {
    code = code.slice(0, embedded.start) +
      "(" + emitJSX(embedded.node) + ")" +
      code.slice(embedded.end);
  }
  return rewriteLoopExpression(code, scope, filename);
}

/** Shared row-expression rewriter for the DOM and SSR output targets. */
export function rewriteRenderExpression(
  source: string,
  scope: ReadonlyMap<string, string>,
  filename: string
): string {
  return rewriteLoopExpression(source, scope, filename);
}

function isIdentifier(value: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}

function literal(value: string | number | boolean | null): string {
  return JSON.stringify(value);
}

class DOMEmitter {
  private nextId = 0;

  constructor(
    private readonly program: RenderProgramIR,
    private readonly runtime: string,
    private readonly templatePrefix: string = runtime,
    private readonly variablePrefix: string = runtime
  ) {}

  private id(hint: string): string {
    return this.variablePrefix + "_" + hint + this.nextId++;
  }

  private templateName(templateId: string): string {
    return this.templatePrefix + "_" + templateId;
  }

  private expression(expression: ExpressionIR, scope: LoopScope): string {
    return emitExpression(
      expression,
      scope,
      this.program.filename,
      node => this.emit(node, scope)
    );
  }

  templateDeclarations(): string[] {
    return this.program.templates.map(template =>
      "const " + this.templateName(template.id) + "=" + this.runtime + ".template(" +
      JSON.stringify(template.markup) + "," + JSON.stringify(template.namespace) + ");"
    );
  }

  private componentProps(node: ComponentNodeIR, scope: LoopScope): string {
    const entries: string[] = [];
    const cachedValues: string[] = [];

    for (const prop of node.props) {
      if (prop.kind === "spread") {
        entries.push("...(" + this.expression(prop.expression, scope) + ")");
      } else if (prop.kind === "static") {
        entries.push(JSON.stringify(prop.name) + ":" + literal(prop.value));
      } else if (prop.kind === "render") {
        const cached = this.id("prop");
        cachedValues.push(cached);
        entries.push(
          "get " + JSON.stringify(prop.name) + "(){if(!" + cached + " || " +
          this.runtime + ".shouldRecreateChildren(" + cached + "))" +
          cached + "=" + this.emit(prop.node, scope) + ";return " + cached + ";}"
        );
      } else {
        entries.push(
          "get " + JSON.stringify(prop.name) + "(){return (" +
          this.expression(prop.expression, scope) + ");}"
        );
      }
    }

    if (node.renderProp) {
      entries.push(
        "children:(" + node.renderProp.parameters.join(",") + ")=>(" +
        this.emit(node.renderProp.body, scope) + ")"
      );
    } else if (node.children.length > 0) {
      const childrenName = this.id("children");
      cachedValues.push(childrenName);
      const childrenValue = this.runtime + ".fragmentFromValues([" +
        node.children.map(child => this.emit(child, scope)).join(",") + "])";
      entries.push(
        "get children(){if(!" + childrenName + " || " +
        this.runtime + ".shouldRecreateChildren(" + childrenName + "))" +
        childrenName + "=" + childrenValue + ";return " + childrenName + ";}"
      );
    }

    return cachedValues.length > 0
      ? "(()=>{let " + cachedValues.join(",") + ";return {" + entries.join(",") + "}})()"
      : "{" + entries.join(",") + "}";
  }

  private emitComponent(node: ComponentNodeIR, scope: LoopScope): string {
    return this.runtime + ".renderComponent(" +
      this.expression(node.expression, scope) + "," +
      this.componentProps(node, scope) + ")";
  }

  private emitKeyCallback(
    expression: ExpressionIR,
    itemName: string,
    indexName: string | undefined,
    scope: LoopScope
  ): string {
    const itemParameter = this.id("keyItem");
    const indexParameter = this.id("keyIndex");
    const keyScope = new Map(scope);

    keyScope.set(itemName, "$keyItem");
    if (indexName) keyScope.set(indexName, "$keyIndex");

    return ",key:(" + itemParameter + "," + indexParameter + ")=>{" +
      "const $keyItem=()=>" + itemParameter + ";" +
      "const $keyIndex=()=>" + indexParameter + ";" +
      "return (" + this.expression(expression, keyScope) + ");}";
  }

  private emitEach(
    node: Extract<RenderNodeIR, { kind: "each" }>,
    scope: LoopScope,
    anchor?: string
  ): string {
    const itemGetter = this.id("getItem");
    const indexGetter = this.id("getIndex");
    const nestedScope = new Map(scope);

    nestedScope.set(node.itemName, itemGetter);
    if (node.indexName) nestedScope.set(node.indexName, indexGetter);

    const source = this.expression(node.source, scope);
    const body = this.emit(node.body, nestedScope);
    const key = node.key
      ? this.emitKeyCallback(node.key, node.itemName, node.indexName, scope)
      : "";
    const options =
      "{trackItem:" + node.trackItem +
      ",trackIndex:" + node.trackIndex +
      key + "}";

    if (anchor) {
      return this.runtime + ".eachBlockFromAnchor(" + anchor +
        ",() => (" + source + "),(" + itemGetter + "," + indexGetter +
        ") => (" + body + ")," + options + ");";
    }

    return this.runtime + ".eachFragment(() => (" + source + "),(" +
      itemGetter + "," + indexGetter + ") => (" + body + ")," + options + ")";
  }

  private emitElementAttribute(
    attribute: AttributeIR,
    element: string,
    scope: LoopScope,
    statements: string[],
    updates: string[]
  ): void {
    switch (attribute.kind) {
      case "static":
        statements.push(
          this.runtime + ".setAttribute(" + element + "," +
          JSON.stringify(attribute.name) + "," + literal(attribute.value) + ");"
        );
        break;

      case "dynamic":
        updates.push(
          this.runtime + ".setAttribute(" + element + "," +
          JSON.stringify(attribute.name) + ",(" +
          this.expression(attribute.expression, scope) + "))"
        );
        break;

      case "event": {
        const binding = this.id("event");
        statements.push(
          "const " + binding + "=" + this.runtime + ".createEventBinding(" +
          element + "," + JSON.stringify(attribute.name) + ");"
        );
        updates.push(
          binding + "(" + this.expression(attribute.expression, scope) + ")"
        );
        break;
      }

      case "ref": {
        const binding = this.id("ref");
        statements.push(
          "const " + binding + "=" + this.runtime + ".createRefBinding(" + element + ");"
        );
        const refValue = this.expression(attribute.expression, scope);
        const refParameter = this.id("refValue");
        const refArgument = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(attribute.expression.code)
          ? "((" + refParameter + ")=>{if(typeof " + refValue + " === \"function\")" +
          refValue + "(" + refParameter + ");else " + refValue + "=" + refParameter + ";})"
          : refValue;
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(attribute.expression.code)) {
          // Identifier refs must be assigned before child components render.
          statements.push(binding + "(" + refArgument + ");");
        } else {
          updates.push(binding + "(" + refArgument + ")");
        }
        break;
      }

      case "spread": {
        const binding = this.id("spread");
        statements.push(
          "const " + binding + "=" + this.runtime + ".createSpreadBinding(" + element + ");"
        );
        updates.push(
          binding + "(" + this.expression(attribute.expression, scope) + ")"
        );
        break;
      }
    }
  }

  private emitElement(
    node: Extract<RenderNodeIR, { kind: "element" }>,
    scope: LoopScope
  ): string {
    const element = this.id("element");
    const statements: string[] = [
      "const " + element + "=" + this.runtime + ".createElement(" +
      JSON.stringify(node.tag) + "," + JSON.stringify(node.namespace ?? "html") + ");"
    ];
    const updates: string[] = [];

    for (const attribute of node.attributes) {
      this.emitElementAttribute(attribute, element, scope, statements, updates);
    }

    for (const child of node.children) {
      statements.push(
        this.runtime + ".appendValue(" + element + "," + this.emit(child, scope) + ");"
      );
    }

    if (updates.length > 0) {
      statements.push(this.runtime + ".templateEffect(()=>{" + updates.join(";") + ";});");
    }

    statements.push("return " + element + ";");
    return "(()=>{" + statements.join("") + "})()";
  }

  private emitTemplate(
    node: Extract<RenderNodeIR, { kind: "template" }>,
    scope: LoopScope
  ): string {
    const fragment = this.id("fragment");
    const statements: string[] = [
      "const " + fragment + "=" + this.templateName(node.templateId) + ".clone();"
    ];
    const updates: string[] = [];
    const nodeNames = new Map<string, string>();

    const getNode = (path: readonly number[]): string => {
      const key = path.join(".");
      let name = nodeNames.get(key);
      if (!name) {
        name = this.id("node");
        nodeNames.set(key, name);
        statements.push(
          "const " + name + "=" + this.runtime + ".nodeAt(" +
          fragment + "," + JSON.stringify(path) + ");"
        );
      }
      return name;
    };

    for (const binding of node.bindings) {
      switch (binding.kind) {
        case "content": {
          const anchor = getNode(binding.path);
          const slot = this.id("slot");
          statements.push(
            "const " + slot + "=" + this.runtime + ".createContentSlotFromAnchor(" + anchor + ");"
          );
          updates.push(
            slot + ".set(() => (" +
            this.expression(binding.expression, scope) + "))"
          );
          break;
        }

        case "raw-content": {
          const element = getNode(binding.elementPath);
          const parts = binding.parts.map(part =>
            part.kind === "static"
              ? JSON.stringify(part.value)
              : this.expression(part.expression, scope)
          );
          updates.push(
            this.runtime + ".setRawTextContent(" + element + ",[" + parts.join(",") + "])"
          );
          break;
        }

        case "attribute": {
          const element = getNode(binding.elementPath);
          updates.push(
            this.runtime + ".setAttribute(" + element + "," +
            JSON.stringify(binding.name) + ",(" +
            this.expression(binding.expression, scope) + "))"
          );
          break;
        }

        case "event": {
          const element = getNode(binding.elementPath);
          const event = this.id("event");
          statements.push(
            "const " + event + "=" + this.runtime + ".createEventBinding(" +
            element + "," + JSON.stringify(binding.name) + ");"
          );
          updates.push(
            event + "(" + this.expression(binding.expression, scope) + ")"
          );
          break;
        }

        case "ref": {
          const element = getNode(binding.elementPath);
          const ref = this.id("ref");
          statements.push(
            "const " + ref + "=" + this.runtime + ".createRefBinding(" + element + ");"
          );
          const refValue = this.expression(binding.expression, scope);
          const refParameter = this.id("refValue");
          const refArgument = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(binding.expression.code)
            ? "((" + refParameter + ")=>{if(typeof " + refValue + " === \"function\")" +
            refValue + "(" + refParameter + ");else " + refValue + "=" + refParameter + ";})"
            : refValue;
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(binding.expression.code)) {
            // A component later in this template may consume this ref as a prop.
            statements.push(ref + "(" + refArgument + ");");
          } else {
            updates.push(ref + "(" + refArgument + ")");
          }
          break;
        }

        case "spread": {
          const element = getNode(binding.elementPath);
          const spread = this.id("spread");
          statements.push(
            "const " + spread + "=" + this.runtime + ".createSpreadBinding(" + element + ");"
          );
          updates.push(
            spread + "(" + this.expression(binding.expression, scope) + ")"
          );
          break;
        }

        case "component": {
          const anchor = getNode(binding.path);
          statements.push(
            this.runtime + ".componentBlockFromAnchor(" + anchor +
            ",() => (" + this.emitComponent(binding.node, scope) + "));"
          );
          break;
        }

        case "conditional": {
          const anchor = getNode(binding.path);
          const condition = this.expression(binding.node.condition, scope);
          const consequent = this.emit(binding.node.consequent, scope);
          const alternate = binding.node.alternate
            ? this.emit(binding.node.alternate, scope)
            : "null";
          statements.push(
            this.runtime + ".conditionalBlockFromAnchor(" + anchor +
            ",() => (" + condition + "),() => (" + consequent +
            "),() => (" + alternate + "));"
          );
          break;
        }

        case "each": {
          const anchor = getNode(binding.path);
          statements.push(this.emitEach(binding.node, scope, anchor));
          break;
        }
      }
    }

    if (updates.length > 0) {
      statements.push(this.runtime + ".templateEffect(()=>{" + updates.join(";") + ";});");
    }

    statements.push("return " + fragment + ";");
    return "(()=>{" + statements.join("") + "})()";
  }

  emit(node: RenderNodeIR, scope: LoopScope = new Map()): string {
    switch (node.kind) {
      case "template":
        return this.emitTemplate(node, scope);
      case "text":
        return this.runtime + ".createText(" + JSON.stringify(node.value) + ")";
      case "dynamic-text":
        return this.runtime + ".dynamicContent(() => (" +
          this.expression(node.expression, scope) + "))";
      case "fragment":
        return this.runtime + ".fragmentFromValues([" +
          node.children.map(child => this.emit(child, scope)).join(",") + "])";
      case "element":
        return this.emitElement(node, scope);
      case "component":
        return this.emitComponent(node, scope);
      case "conditional":
        return this.runtime + ".conditionalFragment(() => (" +
          this.expression(node.condition, scope) + "),() => (" +
          this.emit(node.consequent, scope) + "),() => (" +
          (node.alternate ? this.emit(node.alternate, scope) : "null") + "))";
      case "each":
        return this.emitEach(node, scope);
    }
  }

  module(
    functionName: string,
    parameters: readonly string[],
    runtimeModule: string
  ): string {
    const templates = this.templateDeclarations();

    return [
      "import * as " + this.runtime + " from " + JSON.stringify(runtimeModule) + ";",
      ...templates,
      "export function " + functionName + "(" + parameters.join(",") + "){return " +
      this.emit(this.program.root) + ";}"
    ].join("\n");
  }
}

/** Emits a standalone client module from optimized Render IR. */
export function generateDOMModule(
  program: RenderProgramIR,
  options: DOMCodegenOptions = {}
): string {
  const functionName = options.functionName ?? "render";
  const parameters = options.parameters ?? ["props"];
  const runtime = options.runtimeIdentifier ?? "$";
  const runtimeModule = options.runtimeModule ?? "@vynn-next/render";

  if (!isIdentifier(functionName)) {
    throw new TypeError("[Vynn compiler] Invalid generated function name: " + functionName);
  }
  if (parameters.some(parameter => !isIdentifier(parameter))) {
    throw new TypeError("[Vynn compiler] Generated function parameters must be identifiers.");
  }
  if (!isIdentifier(runtime)) {
    throw new TypeError("[Vynn compiler] Invalid generated runtime identifier: " + runtime);
  }

  const templatePrefix = options.templatePrefix ?? runtime;
  const variablePrefix = options.variablePrefix ?? runtime;
  if (!isIdentifier(templatePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid template prefix: " + templatePrefix);
  }
  if (!isIdentifier(variablePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid generated variable prefix: " + variablePrefix);
  }

  return new DOMEmitter(
    program,
    runtime,
    templatePrefix,
    variablePrefix
  ).module(functionName, parameters, runtimeModule);
}

export function generateDOMExpression(
  program: RenderProgramIR,
  options: DOMExpressionOptions = {}
): DOMExpressionResult {
  const runtime = options.runtimeIdentifier ?? "$";
  const templatePrefix = options.templatePrefix ?? runtime;
  const variablePrefix = options.variablePrefix ?? runtime;

  if (!isIdentifier(runtime)) {
    throw new TypeError("[Vynn compiler] Invalid generated runtime identifier: " + runtime);
  }
  if (!isIdentifier(templatePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid template prefix: " + templatePrefix);
  }
  if (!isIdentifier(variablePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid generated variable prefix: " + variablePrefix);
  }

  const emitter = new DOMEmitter(program, runtime, templatePrefix, variablePrefix);
  return {
    expression: emitter.emit(program.root),
    templateDeclarations: emitter.templateDeclarations()
  };
}
