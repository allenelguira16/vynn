import type {
  ComponentNodeIR,
  ExpressionIR,
  RenderNodeIR,
  RenderProgramIR
} from "./ir.js";
import { rewriteRenderExpression } from "./codegen-dom.js";

export interface SSRCodegenOptions {
  readonly functionName?: string;
  readonly parameters?: readonly string[];
  readonly runtimeIdentifier?: string;
  readonly runtimeModule?: string;
  readonly variablePrefix?: string;
}

export interface SSRExpressionOptions {
  readonly runtimeIdentifier?: string;
  readonly variablePrefix?: string;
}

type Scope = ReadonlyMap<string, string>;

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);

function identifier(value: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}

class SSREmitter {
  private counter = 0;
  private readonly templates: Map<string, string>;

  constructor(
    private readonly program: RenderProgramIR,
    private readonly runtime: string,
    private readonly variablePrefix: string = runtime
  ) {
    this.templates = new Map(program.templates.map(template => [template.id, template.ssrMarkup]));
  }

  private id(prefix: string): string {
    return this.variablePrefix + "_" + prefix + this.counter++;
  }

  private expressionValue(value: ExpressionIR, scope: Scope): string {
    let code = value.code;
    for (const embedded of [...(value.jsx ?? [])].sort((left, right) => right.start - left.start)) {
      const source = "(async function*(){" + this.emit(embedded.node, scope) + "})()";
      code = code.slice(0, embedded.start) + source + code.slice(embedded.end);
    }
    return rewriteRenderExpression(code, scope, this.program.filename);
  }

  private componentProps(node: ComponentNodeIR, scope: Scope): string {
    const entries: string[] = [];
    const cachedValues: string[] = [];

    for (const prop of node.props) {
      if (prop.kind === "spread") {
        entries.push("...(" + this.expressionValue(prop.expression, scope) + ")");
      } else if (prop.kind === "static") {
        entries.push(JSON.stringify(prop.name) + ":" + JSON.stringify(prop.value));
      } else if (prop.kind === "render") {
        const cached = this.id("prop");
        cachedValues.push(cached);
        const children = this.emit(prop.node, scope);
        entries.push(
          "get " + JSON.stringify(prop.name) + "(){return " + cached + " ?? (" +
          cached + " = {[Symbol.asyncIterator]:()=> (async function*(){" + children + "})()});}"
        );
      } else {
        entries.push(
          "get " + JSON.stringify(prop.name) + "(){return (" +
          this.expressionValue(prop.expression, scope) + ");}"
        );
      }
    }

    if (node.renderProp) {
      const children = this.emit(node.renderProp.body, scope);
      entries.push(
        "children:(" + node.renderProp.parameters.join(",") +
        ") => (async function*(){" + children + "})()"
      );
    } else if (node.children.length > 0) {
      const children = node.children.map(child => this.emit(child, scope)).join("");
      const childrenName = this.id("children");
      cachedValues.push(childrenName);
      entries.push(
        "get children(){return " + childrenName + " ?? (" +
        childrenName + " = {[Symbol.asyncIterator]:()=> (async function*(){" + children + "})()});}"
      );
    }

    return cachedValues.length > 0
      ? "(()=>{let " + cachedValues.join(",") + ";return {" + entries.join(",") + "}})()"
      : "{" + entries.join(",") + "}";
  }

  private component(node: ComponentNodeIR, scope: Scope): string {
    return "yield* " + this.runtime + ".renderValueToAsyncChunks(" +
      this.expressionValue(node.expression, scope) + "(" +
      this.componentProps(node, scope) + "));";
  }

  private emitEach(
    node: Extract<RenderNodeIR, { kind: "each" }>,
    scope: Scope
  ): string {
    const values = this.id("items");
    const item = this.id("item");
    const index = this.id("index");
    const getItem = this.id("getItem");
    const getIndex = this.id("getIndex");
    const nested = new Map(scope);

    nested.set(node.itemName, getItem);
    if (node.indexName) nested.set(node.indexName, getIndex);

    const body = this.emit(node.body, nested);
    const source = this.expressionValue(node.source, scope);

    return (
      "{const " + values + "=(" + source + ");" +
      "let " + index + "=0;" +
      "for(const " + item + " of " + values + "){" +
      "const " + getItem + "=()=>" + item + ";" +
      "const " + getIndex + "=()=>" + index + ";" +
      body +
      index + "++;" +
      "}}"
    );
  }

  private emitStaticAttribute(name: string, value: string | number | boolean | null): string {
    return "yield " + this.runtime + ".serializeAttributeValue(" +
      JSON.stringify(name) + "," + JSON.stringify(value) + ");";
  }

  private emitSSRRef(expression: ExpressionIR, scope: Scope): string {
    const reference = this.expressionValue(expression, scope);
    if (!identifier(reference)) return "";
    const target = this.id("portalTarget");
    return "const " + target + "=" + this.runtime + ".createSSRPortalTarget();" +
      "if(typeof " + reference + " === \"function\")" +
      reference + "(" + target + ");else " + reference + "=" + target + ";" +
      "yield " + this.runtime + ".serializeAttributeValue(\"data-vynn-portal-target\"," +
      target + ".id);";
  }

  private emitElement(
    node: Extract<RenderNodeIR, { kind: "element" }>,
    scope: Scope
  ): string {
    const statements: string[] = [
      "yield " + JSON.stringify("<" + node.tag) + ";"
    ];

    for (const attribute of node.attributes) {
      switch (attribute.kind) {
        case "static":
          statements.push(this.emitStaticAttribute(attribute.name, attribute.value));
          break;
        case "dynamic":
          statements.push(
            "yield " + this.runtime + ".serializeAttributeValue(" +
            JSON.stringify(attribute.name) + ",(" +
            this.expressionValue(attribute.expression, scope) + "));"
          );
          break;
        case "spread":
          statements.push(
            "yield " + this.runtime + ".serializeSpreadAttributes(" +
            this.expressionValue(attribute.expression, scope) + ");"
          );
          break;
        case "event":
          break;
        case "ref":
          statements.push(this.emitSSRRef(attribute.expression, scope));
          break;
      }
    }

    statements.push('yield ">";');
    if (!voidElements.has(node.tag.toLowerCase())) {
      statements.push(...node.children.map(child => this.emit(child, scope)));
      statements.push("yield " + JSON.stringify("</" + node.tag + ">") + ";");
    }

    return statements.join("");
  }

  private emitTemplate(
    node: Extract<RenderNodeIR, { kind: "template" }>,
    scope: Scope
  ): string {
    const markup = this.templates.get(node.templateId);
    if (markup === undefined) {
      throw new Error("[Vynn compiler] Missing SSR template " + node.templateId + ".");
    }

    const attributeBindings = node.bindings.filter(binding =>
      binding.kind === "attribute" || binding.kind === "spread"
    );
    const refBindings = node.bindings.filter(binding =>
      binding.kind === "ref" && binding.ssrIndex !== undefined
    );
    const rawContentBindings = node.bindings.filter(binding =>
      binding.kind === "raw-content"
    );
    const childBindings = node.bindings.filter(binding =>
      binding.kind === "content" ||
      binding.kind === "component" ||
      binding.kind === "conditional" ||
      binding.kind === "each"
    );

    const statements: string[] = [];
    let cursor = 0;
    let childIndex = 0;
    let match: RegExpExecArray | null;
    const markerPattern = / data-vynn-bind-(attr|spread|raw|ref)-(\d+)=""|<!--vynn:(\d+)-->/g;

    while ((match = markerPattern.exec(markup)) !== null) {
      const staticPart = markup.slice(cursor, match.index);
      if (staticPart) statements.push("yield " + JSON.stringify(staticPart) + ";");

      if (match[1] === "ref") {
        const markerIndex = Number(match[2]);
        const binding = refBindings.find(candidate =>
          candidate.kind === "ref" && candidate.ssrIndex === markerIndex
        );
        if (!binding || binding.kind !== "ref") {
          throw new Error("[Vynn compiler] Missing SSR ref binding " + markerIndex + ".");
        }
        statements.push(this.emitSSRRef(binding.expression, scope));
      } else if (match[1] === "raw") {
        const markerIndex = Number(match[2]);
        const binding = rawContentBindings.find(candidate =>
          candidate.kind === "raw-content" && candidate.ssrIndex === markerIndex
        );
        if (!binding) {
          throw new Error("[Vynn compiler] Missing SSR raw-text binding " + markerIndex + ".");
        }

        // Raw-text markers live on the opening element because comments inside
        // RCDATA/raw-text parsing modes are not DOM comment nodes.
        statements.push("yield " + JSON.stringify(match[0]) + ";");
        const tagEnd = markup.indexOf(">", markerPattern.lastIndex);
        if (tagEnd < 0) {
          throw new Error("[Vynn compiler] Unterminated raw-text opening tag.");
        }
        const openingTail = markup.slice(markerPattern.lastIndex, tagEnd + 1);
        if (openingTail) statements.push("yield " + JSON.stringify(openingTail) + ";");

        for (const part of binding.parts) {
          if (part.kind === "static") {
            statements.push(
              "yield " + (binding.mode === "rcdata"
                ? this.runtime + ".escapeText(" + JSON.stringify(part.value) + ")"
                : JSON.stringify(part.value)) + ";"
            );
          } else if (binding.mode === "rcdata") {
            statements.push(
              "yield* " + this.runtime + ".renderValueToAsyncChunks(" +
              this.expressionValue(part.expression, scope) + ");"
            );
          } else {
            const rawValue = this.id("rawText");
            statements.push(
              "const " + rawValue + "=(" +
              this.expressionValue(part.expression, scope) +
              ");yield (" + rawValue + " == null || typeof " + rawValue +
              " === \"boolean\" ? \"\" : String(" + rawValue + "));"
            );
          }
        }

        cursor = tagEnd + 1;
        continue;
      }

      if (match[1] === "attr" || match[1] === "spread") {
        const markerIndex = Number(match[2]);
        const binding = attributeBindings.find(candidate =>
          (candidate.kind === "attribute" || candidate.kind === "spread") &&
          candidate.ssrIndex === markerIndex
        );

        if (!binding) {
          throw new Error("[Vynn compiler] Missing SSR attribute binding " + markerIndex + ".");
        }

        if (binding.kind === "attribute") {
          statements.push(
            "yield " + this.runtime + ".serializeAttributeValue(" +
            JSON.stringify(binding.name) + ",(" +
            this.expressionValue(binding.expression, scope) + "));"
          );
        } else {
          statements.push(
            "yield " + this.runtime + ".serializeSpreadAttributes(" +
            this.expressionValue(binding.expression, scope) + ");"
          );
        }
      } else if (match[1] !== "ref") {
        statements.push("yield " + JSON.stringify(match[0]) + ";");
        const binding = childBindings[childIndex++];
        if (!binding) {
          throw new Error("[Vynn compiler] Missing SSR child binding " + match[3] + ".");
        }

        switch (binding.kind) {
          case "content":
            statements.push(
              "yield* " + this.runtime + ".renderValueToAsyncChunks(" +
              this.expressionValue(binding.expression, scope) + ");"
            );
            break;

          case "component":
            statements.push(this.component(binding.node, scope));
            break;

          case "conditional": {
            const condition = this.expressionValue(binding.node.condition, scope);
            const consequent = this.emit(binding.node.consequent, scope);
            const alternate = binding.node.alternate ? this.emit(binding.node.alternate, scope) : "";
            statements.push(
              "if(" + condition + "){" + consequent + "}" +
              (binding.node.alternate ? "else{" + alternate + "}" : "")
            );
            break;
          }

          case "each":
            statements.push(this.emitEach(binding.node, scope));
            break;
        }

        statements.push(
          "yield " + JSON.stringify("<!--/vynn:" + match[3] + "-->") + ";"
        );
      }

      cursor = match.index + match[0].length;
    }

    const trailing = markup.slice(cursor);
    if (trailing) statements.push("yield " + JSON.stringify(trailing) + ";");
    return statements.join("");
  }

  emit(node: RenderNodeIR, scope: Scope = new Map()): string {
    switch (node.kind) {
      case "template":
        return this.emitTemplate(node, scope);
      case "text":
        return "yield " + this.runtime + ".escapeText(" + JSON.stringify(node.value) + ");";
      case "dynamic-text":
        return "yield* " + this.runtime + ".renderValueToAsyncChunks(" +
          this.expressionValue(node.expression, scope) + ");";
      case "fragment":
        return node.children.map(child => this.emit(child, scope)).join("");
      case "element":
        return this.emitElement(node, scope);
      case "component":
        return this.component(node, scope);
      case "conditional": {
        const condition = this.expressionValue(node.condition, scope);
        const consequent = this.emit(node.consequent, scope);
        const alternate = node.alternate ? this.emit(node.alternate, scope) : "";
        return "if(" + condition + "){" + consequent + "}" +
          (node.alternate ? "else{" + alternate + "}" : "");
      }
      case "each":
        return this.emitEach(node, scope);
    }
  }

  expression(): string {
    return "(async function*(){" + this.emit(this.program.root) + "})()";
  }

  module(
    functionName: string,
    parameters: readonly string[],
    runtimeModule: string
  ): string {
    return [
      "import * as " + this.runtime + " from " + JSON.stringify(runtimeModule) + ";",
      "export async function* " + functionName + "(" + parameters.join(",") + "){" +
      this.emit(this.program.root) +
      "}"
    ].join("\n");
  }
}

/** Emits a server generator that yields HTML chunks from the same Render IR as CSR. */
export function generateSSRModule(
  program: RenderProgramIR,
  options: SSRCodegenOptions = {}
): string {
  const functionName = options.functionName ?? "renderSSR";
  const parameters = options.parameters ?? ["props"];
  const runtime = options.runtimeIdentifier ?? "$";
  const runtimeModule = options.runtimeModule ?? "@vynn-next/server";

  if (!identifier(functionName)) {
    throw new TypeError("[Vynn compiler] Invalid SSR function name: " + functionName);
  }
  if (!identifier(runtime)) {
    throw new TypeError("[Vynn compiler] Invalid SSR runtime identifier: " + runtime);
  }
  if (parameters.some(parameter => !identifier(parameter))) {
    throw new TypeError("[Vynn compiler] SSR parameters must be identifiers.");
  }

  const variablePrefix = options.variablePrefix ?? runtime;
  if (!identifier(variablePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid SSR variable prefix: " + variablePrefix);
  }

  return new SSREmitter(program, runtime, variablePrefix).module(functionName, parameters, runtimeModule);
}

export function generateSSRExpression(
  program: RenderProgramIR,
  options: SSRExpressionOptions = {}
): string {
  const runtime = options.runtimeIdentifier ?? "$";
  const variablePrefix = options.variablePrefix ?? runtime;

  if (!identifier(runtime)) {
    throw new TypeError("[Vynn compiler] Invalid SSR runtime identifier: " + runtime);
  }
  if (!identifier(variablePrefix)) {
    throw new TypeError("[Vynn compiler] Invalid SSR variable prefix: " + variablePrefix);
  }

  return new SSREmitter(program, runtime, variablePrefix).expression();
}
