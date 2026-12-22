import { decodeHTML } from "entities";
import {
  createRenderProgram,
  type AttributeIR,
  type ComponentPropIR,
  type DynamicAttributeIR,
  type ExpressionIR,
  type RenderNodeIR,
  type StaticAttributeValue
} from "./ir.js";
import { optimizeRenderProgram } from "./optimize.js";
import { parseVynnSource, type VynnSourceLanguage } from "./parse.js";

type AstRecord = Record<string, unknown>;

function asRecord(value: unknown): AstRecord | undefined {
  return typeof value === "object" && value !== null
    ? value as AstRecord
    : undefined;
}

function nodeType(value: unknown): string | undefined {
  const node = asRecord(value);
  return typeof node?.type === "string" ? node.type : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function property(node: unknown, name: string): unknown {
  return asRecord(node)?.[name];
}

const transparentExpressionTypes = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSNonNullExpression",
  "TSInstantiationExpression"
]);

/** Remove syntax-only TypeScript/parenthesis wrappers before JSX lowering. */
function unwrapTransparentExpression(node: unknown): unknown {
  let current = node;
  while (transparentExpressionTypes.has(nodeType(current) ?? "")) {
    const expression = property(current, "expression");
    if (expression === undefined) break;
    current = expression;
  }
  return current;
}

function expressionIR(node: unknown, source: string, filename: string): ExpressionIR {
  const start = property(node, "start");
  const end = property(node, "end");

  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    start < 0 ||
    end < start ||
    end > source.length
  ) {
    throw new SyntaxError(
      "[Vynn compiler] Missing or invalid expression source range in " + filename + "."
    );
  }

  const code = source.slice(start, end);
  const jsx: import("./ir.js").EmbeddedJSXIR[] = [];
  const seen = new WeakSet<object>();

  const collect = (value: unknown): void => {
    const record = asRecord(value);
    if (!record || seen.has(record)) return;
    seen.add(record);

    if (record.type === "JSXElement" || record.type === "JSXFragment") {
      const jsxStart = record.start;
      const jsxEnd = record.end;
      if (
        typeof jsxStart !== "number" ||
        typeof jsxEnd !== "number" ||
        jsxStart < start ||
        jsxEnd < jsxStart ||
        jsxEnd > end
      ) {
        throw new SyntaxError(
          "[Vynn compiler] Invalid embedded JSX source range in " + filename + "."
        );
      }
      jsx.push({
        start: jsxStart - start,
        end: jsxEnd - start,
        node: lowerNode(value, source, filename)
      });
      return;
    }

    for (const [key, child] of Object.entries(record)) {
      if (
        key === "start" || key === "end" || key === "loc" || key === "range" ||
        key === "comments" || key === "tokens" || key === "parent"
      ) continue;
      if (Array.isArray(child)) {
        for (const entry of child) collect(entry);
      } else if (typeof child === "object" && child !== null) {
        collect(child);
      }
    }
  };

  collect(node);
  jsx.sort((left, right) => left.start - right.start);
  return { code, ...(jsx.length > 0 ? { jsx } : {}) };
}

function isExpressionContainer(node: unknown): boolean {
  return nodeType(node) === "JSXExpressionContainer";
}

function getExpressionFromContainer(node: unknown): unknown {
  return property(node, "expression");
}

function isEmptyJSXExpression(node: unknown): boolean {
  return nodeType(node) === "JSXEmptyExpression";
}

function jsxIdentifierName(node: unknown): string {
  const type = nodeType(node);

  if (type === "JSXIdentifier") {
    const name = property(node, "name");
    if (typeof name === "string") return name;
  }

  if (type === "JSXMemberExpression") {
    return jsxIdentifierName(property(node, "object")) +
      "." +
      jsxIdentifierName(property(node, "property"));
  }

  throw new SyntaxError(
    "[Vynn compiler] Unsupported JSX tag name. Use an intrinsic name or component member expression."
  );
}

function jsxAttributeName(node: unknown): string {
  const type = nodeType(node);

  if (type === "JSXIdentifier") {
    const name = property(node, "name");
    if (typeof name === "string") return name;
  }

  if (type === "JSXNamespacedName") {
    const namespace = property(property(node, "namespace"), "name");
    const name = property(property(node, "name"), "name");
    if (typeof namespace === "string" && typeof name === "string") {
      return namespace + ":" + name;
    }
  }

  throw new SyntaxError("[Vynn compiler] Unsupported JSX attribute name.");
}

function isComponentTag(node: unknown, name: string): boolean {
  return nodeType(node) === "JSXMemberExpression" || /^[A-Z]/.test(name);
}

function normalizeJSXText(value: string): string {
  if (!value.includes("\n") && !value.includes("\r")) return decodeHTML(value);

  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const normalized: string[] = [];

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index]!.replace(/\t/g, " ");
    if (index !== 0) line = line.trimStart();
    if (index !== lines.length - 1) line = line.trimEnd();
    if (!line.trim()) continue;
    normalized.push(line);
  }

  return decodeHTML(normalized.join(" "));
}

function staticLiteral(node: unknown): StaticAttributeValue | undefined {
  if (nodeType(node) !== "Literal") return undefined;
  const value = property(node, "value");

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  return undefined;
}

function isStaticExpression(node: unknown): boolean {
  return nodeType(node) === "Literal";
}

function findMapCallback(node: unknown): {
  source: unknown;
  callback: AstRecord;
} | undefined {
  if (nodeType(node) !== "CallExpression") return undefined;
  const callee = asRecord(property(node, "callee"));
  if (nodeType(callee) !== "MemberExpression") return undefined;

  const propertyNode = property(callee, "property");
  const propertyName = nodeType(propertyNode) === "Identifier"
    ? property(propertyNode, "name")
    : nodeType(propertyNode) === "Literal"
      ? property(propertyNode, "value")
      : undefined;

  if (propertyName !== "map") return undefined;

  const callback = asRecord(array(property(node, "arguments"))[0]);
  if (!callback || !["ArrowFunctionExpression", "FunctionExpression"].includes(String(callback.type))) {
    return undefined;
  }

  return { source: property(callee, "object"), callback };
}

function callbackBody(callback: AstRecord): unknown {
  const body = asRecord(callback.body);
  if (!body) return undefined;
  if (body.type !== "BlockStatement") return body;

  const statements = array(body.body);
  for (const statement of statements) {
    if (nodeType(statement) === "ReturnStatement") {
      return property(statement, "argument");
    }
  }
  return undefined;
}

function getCallbackParameterName(callback: AstRecord, index: number): string | undefined {
  const parameter = array(callback.params)[index];
  if (nodeType(parameter) !== "Identifier") return undefined;
  const name = property(parameter, "name");
  return typeof name === "string" ? name : undefined;
}

function findKeyExpression(element: unknown): unknown | undefined {
  if (nodeType(element) !== "JSXElement") return undefined;
  const opening = property(element, "openingElement");

  for (const attribute of array(property(opening, "attributes"))) {
    if (nodeType(attribute) !== "JSXAttribute") continue;
    if (jsxAttributeName(property(attribute, "name")) !== "key") continue;

    const value = property(attribute, "value");
    if (value == null) return undefined;
    if (!isExpressionContainer(value)) return value;
    const expression = getExpressionFromContainer(value);
    return isEmptyJSXExpression(expression) ? undefined : expression;
  }

  return undefined;
}

export function findJSXExpression(node: unknown, seen = new Set<object>()): unknown | undefined {
  const record = asRecord(node);
  if (!record || seen.has(record)) return undefined;
  seen.add(record);

  const type = record.type;
  if (type === "JSXElement" || type === "JSXFragment") return node;

  if (
    type === "ConditionalExpression" ||
    (type === "LogicalExpression" && record.operator === "&&")
  ) {
    if (
      findJSXExpression(record.consequent ?? record.right, new Set(seen)) ||
      findJSXExpression(record.alternate, new Set(seen))
    ) return node;
  }

  if (type === "CallExpression" && findMapCallback(node)) {
    const callback = findMapCallback(node)!.callback;
    if (findJSXExpression(callbackBody(callback), new Set(seen))) return node;
  }

  if (type === "ArrayExpression") {
    for (const item of array(record.elements)) {
      if (findJSXExpression(item, new Set(seen))) return node;
    }
  }

  for (const [key, value] of Object.entries(record)) {
    if (key === "loc" || key === "range" || key === "parent" || key === "comments") continue;

    if (Array.isArray(value)) {
      for (const child of value) {
        const found = findJSXExpression(child, new Set(seen));
        if (found !== undefined) return found;
      }
    } else {
      const found = findJSXExpression(value, new Set(seen));
      if (found !== undefined) return found;
    }
  }

  return undefined;
}

function lowerMapExpression(
  node: unknown,
  source: string,
  filename: string
): RenderNodeIR | undefined {
  const map = findMapCallback(node);
  if (!map) return undefined;

  const itemName = getCallbackParameterName(map.callback, 0);
  if (!itemName) {
    throw new SyntaxError(
      "[Vynn compiler] A JSX-producing .map() callback must have an identifier item parameter."
    );
  }

  const indexName = getCallbackParameterName(map.callback, 1);
  const bodyNode = callbackBody(map.callback);
  if (!bodyNode) {
    throw new SyntaxError("[Vynn compiler] A JSX-producing .map() callback must return a value.");
  }

  const loweredBody = lowerNode(bodyNode, source, filename);
  if (!loweredBody) return undefined;

  const keyNode = findKeyExpression(bodyNode);
  return {
    kind: "each",
    source: expressionIR(map.source, source, filename),
    itemName,
    ...(indexName ? { indexName } : {}),
    ...(keyNode ? { key: expressionIR(keyNode, source, filename) } : {}),
    body: loweredBody,
    // Until binding analysis is available, tracking is conservative and correct.
    // A later IR pass can remove either source when the callback does not read it.
    trackItem: true,
    trackIndex: indexName !== undefined
  };
}

function lowerExpression(
  node: unknown,
  source: string,
  filename: string
): RenderNodeIR | null {
  node = unwrapTransparentExpression(node);
  const type = nodeType(node);
  if (!type) return null;

  if (type === "JSXElement" || type === "JSXFragment") {
    return lowerNode(node, source, filename);
  }

  if (type === "Literal") {
    const value = property(node, "value");
    if (value == null || typeof value === "boolean") return null;
    if (typeof value === "string" || typeof value === "number") {
      return { kind: "text", value: String(value) };
    }
  }

  if (type === "ConditionalExpression") {
    const consequent = lowerExpression(property(node, "consequent"), source, filename);
    const alternate = lowerExpression(property(node, "alternate"), source, filename);

    return {
      kind: "conditional",
      condition: expressionIR(property(node, "test"), source, filename),
      consequent: consequent ?? { kind: "text", value: "" },
      ...(alternate ? { alternate } : {})
    };
  }

  if (type === "LogicalExpression" && property(node, "operator") === "&&") {
    const consequent = lowerExpression(property(node, "right"), source, filename);
    if (consequent) {
      return {
        kind: "conditional",
        condition: expressionIR(property(node, "left"), source, filename),
        consequent
      };
    }
  }

  if (type === "CallExpression") {
    const each = lowerMapExpression(node, source, filename);
    if (each) return each;
  }

  if (type === "ArrayExpression") {
    const children = array(property(node, "elements"))
      .map(child => lowerExpression(child, source, filename))
      .filter((child): child is RenderNodeIR => child !== null);

    return { kind: "fragment", children };
  }

  return {
    kind: "dynamic-text",
    expression: expressionIR(node, source, filename)
  };
}

function lowerAttributeValue(
  name: string,
  value: unknown,
  source: string,
  filename: string
): AttributeIR {
  if (value == null) return { kind: "static", name, value: true };

  if (nodeType(value) === "Literal") {
    const literal = staticLiteral(value);
    if (literal !== undefined) return { kind: "static", name, value: literal };
  }

  if (isExpressionContainer(value)) {
    const expression = getExpressionFromContainer(value);
    if (isEmptyJSXExpression(expression)) {
      return { kind: "static", name, value: null };
    }

    if (isStaticExpression(expression)) {
      const literal = staticLiteral(expression);
      if (literal !== undefined) return { kind: "static", name, value: literal };
    }

    const unwrapped = unwrapTransparentExpression(expression);
    const expressionType = nodeType(unwrapped);
    const isFunctionExpression =
      expressionType === "ArrowFunctionExpression" ||
      expressionType === "FunctionExpression";
    if (findJSXExpression(unwrapped) && !isFunctionExpression) {
      throw new SyntaxError(
        "[Vynn compiler] JSX values cannot be assigned to intrinsic DOM attributes; use a component prop instead."
      );
    }

    const ir: DynamicAttributeIR = {
      kind: "dynamic",
      name,
      expression: expressionIR(expression, source, filename),
      mode:
        name === "class" || name === "className"
          ? "class"
          : name === "style"
            ? "style"
            : ["value", "checked", "selected", "disabled", "muted", "multiple", "readOnly", "indeterminate"].includes(name)
              ? "property"
              : "attribute"
    };

    if (/^on[A-Z]/.test(name)) return { kind: "event", name, expression: ir.expression };
    if (name === "ref") return { kind: "ref", expression: ir.expression };
    return ir;
  }

  throw new SyntaxError("[Vynn compiler] Unsupported JSX attribute value for " + name + ".");
}

function lowerComponentProp(
  name: string,
  value: unknown,
  source: string,
  filename: string
): ComponentPropIR {
  if (value == null) return { kind: "static", name, value: true };

  if (nodeType(value) === "Literal") {
    const literal = staticLiteral(value);
    if (literal !== undefined) return { kind: "static", name, value: literal };
  }

  if (isExpressionContainer(value)) {
    const expression = getExpressionFromContainer(value);
    if (isEmptyJSXExpression(expression)) {
      return { kind: "static", name, value: null };
    }

    if (isStaticExpression(expression)) {
      const literal = staticLiteral(expression);
      if (literal !== undefined) return { kind: "static", name, value: literal };
    }

    const unwrappedExpression = unwrapTransparentExpression(expression);
    if (findJSXExpression(unwrappedExpression)) {
      const type = nodeType(unwrappedExpression);
      const isMapCall = type === "CallExpression" && findMapCallback(expression) !== undefined;
      const isAndExpression =
        type === "LogicalExpression" && property(expression, "operator") === "&&";
      const renderableTypes = new Set([
        "JSXElement",
        "JSXFragment",
        "ConditionalExpression",
        "ArrayExpression"
      ]);
      if (
        (type !== undefined && renderableTypes.has(type)) ||
        isAndExpression ||
        isMapCall
      ) {
        const rendered = lowerExpression(unwrappedExpression, source, filename);
        if (rendered) return { kind: "render", name, node: rendered };
      }

      // JSX can occur inside callbacks, logical expressions, object literals,
      // and nested function scopes. expressionIR lowers the JSX subexpressions
      // without changing the surrounding JavaScript control flow.
    }

    return {
      kind: "dynamic",
      name,
      expression: expressionIR(expression, source, filename)
    };
  }

  throw new SyntaxError("[Vynn compiler] Unsupported component prop value for " + name + ".");
}

function parameterSource(parameter: unknown, source: string): string {
  const node = asRecord(parameter);
  if (
    !node ||
    typeof node.start !== "number" ||
    typeof node.end !== "number" ||
    node.start < 0 ||
    node.end < node.start ||
    node.end > source.length
  ) {
    throw new SyntaxError("[Vynn compiler] Invalid render-prop parameter source range.");
  }

  const parameterStart = node.start as number;
  const parameterEnd = node.end as number;
  const removals: Array<{ start: number; end: number }> = [];
  const visited = new WeakSet<object>();

  const visit = (value: unknown): void => {
    const record = asRecord(value);
    if (!record || visited.has(record)) return;
    visited.add(record);

    const annotation = asRecord(record.typeAnnotation);
    if (
      annotation &&
      typeof annotation.start === "number" &&
      typeof annotation.end === "number" &&
      annotation.start >= parameterStart &&
      annotation.end <= parameterEnd &&
      annotation.end >= annotation.start
    ) {
      let start = annotation.start;
      // Oxc's TSTypeAnnotation range may begin after the colon. Remove the
      // separator and an optional-parameter marker as part of TS erasure.
      if (source[start] !== ":") {
        while (start > parameterStart && /\s/.test(source[start - 1]!)) start--;
        if (source[start - 1] === ":") start--;
      }
      if (source[start - 1] === "?") start--;
      removals.push({ start, end: annotation.end });
    }

    for (const [key, child] of Object.entries(record)) {
      if (
        key === "typeAnnotation" ||
        key === "parent" ||
        key === "loc" ||
        key === "range" ||
        key === "comments" ||
        key === "tokens"
      ) continue;

      if (Array.isArray(child)) {
        for (const entry of child) visit(entry);
      } else if (typeof child === "object" && child !== null) {
        visit(child);
      }
    }
  };

  visit(parameter);
  let output = source.slice(parameterStart, parameterEnd);
  removals.sort((left, right) => right.start - left.start);

  for (const removal of removals) {
    output =
      output.slice(0, removal.start - parameterStart) +
      output.slice(removal.end - parameterStart);
  }

  return output;
}

function lowerComponentRenderProp(
  children: readonly unknown[],
  source: string,
  filename: string
): { parameters: readonly string[]; body: RenderNodeIR } | undefined {
  // JSX parsers preserve indentation as JSXText nodes. They are formatting,
  // not additional component children, and must not hide a render-prop callback.
  const meaningfulChildren = children.filter(child => {
    const type = nodeType(child);
    if (type === "JSXEmptyExpression") return false;
    if (type !== "JSXText") return true;

    const text = property(child, "value");
    return typeof text !== "string" || normalizeJSXText(text).trim().length > 0;
  });

  if (
    meaningfulChildren.length !== 1 ||
    nodeType(meaningfulChildren[0]) !== "JSXExpressionContainer"
  ) {
    return undefined;
  }

  const expression = unwrapTransparentExpression(
    getExpressionFromContainer(meaningfulChildren[0])
  );
  const type = nodeType(expression);
  if (type !== "ArrowFunctionExpression" && type !== "FunctionExpression") {
    return undefined;
  }

  const callback = asRecord(expression);
  if (!callback) return undefined;
  const bodyNode = callbackBody(callback);
  if (!bodyNode) return undefined;

  const params = array(callback.params).map(parameter => {
    const range = asRecord(parameter);
    if (
      typeof range?.start !== "number" ||
      typeof range.end !== "number" ||
      range.start < 0 ||
      range.end < range.start ||
      range.end > source.length
    ) {
      throw new SyntaxError("[Vynn compiler] Invalid render-prop parameter source range.");
    }
    return parameterSource(parameter, source);
  });

  return {
    parameters: params,
    body: lowerNode(bodyNode, source, filename)
  };
}

function lowerElement(
  node: unknown,
  source: string,
  filename: string
): RenderNodeIR {
  const opening = property(node, "openingElement");
  const nameNode = property(opening, "name");
  const tag = jsxIdentifierName(nameNode);
  const component = isComponentTag(nameNode, tag);
  const attributes: AttributeIR[] = [];
  const props: ComponentPropIR[] = [];
  let key: ExpressionIR | undefined;

  for (const attribute of array(property(opening, "attributes"))) {
    const type = nodeType(attribute);

    if (type === "JSXSpreadAttribute") {
      const argument = property(attribute, "argument");
      if (findJSXExpression(argument) && !component) {
        throw new SyntaxError(
          "[Vynn compiler] JSX inside an intrinsic spread object cannot produce DOM attributes."
        );
      }
      const expression = expressionIR(argument, source, filename);
      if (component) props.push({ kind: "spread", expression });
      else attributes.push({ kind: "spread", expression });
      continue;
    }

    if (type !== "JSXAttribute") continue;
    const attributeName = jsxAttributeName(property(attribute, "name"));
    if (attributeName.toLowerCase().startsWith("data-vynn-bind-")) {
      throw new SyntaxError("[Vynn compiler] Attribute names beginning with data-vynn-bind- are reserved for compiler output.");
    }
    const value = property(attribute, "value");

    if (attributeName === "key") {
      if (value != null) {
        const expression = isExpressionContainer(value)
          ? getExpressionFromContainer(value)
          : value;
        if (!isEmptyJSXExpression(expression)) key = expressionIR(expression, source, filename);
      }
      continue;
    }

    if (component) {
      props.push(lowerComponentProp(attributeName, value, source, filename));
    } else {
      attributes.push(lowerAttributeValue(attributeName, value, source, filename));
    }
  }

  const rawChildren = array(property(node, "children"));
  const renderProp = component
    ? lowerComponentRenderProp(rawChildren, source, filename)
    : undefined;
  const children = renderProp
    ? []
    : lowerChildren(rawChildren, source, filename);

  if (component) {
    return {
      kind: "component",
      expression: { code: tag },
      props,
      ...(key ? { key } : {}),
      ...(renderProp ? { renderProp } : {}),
      children
    };
  }

  return {
    kind: "element",
    tag,
    namespace: tag.toLowerCase() === "svg" ? "svg" : tag.toLowerCase() === "math" ? "mathml" : undefined,
    attributes,
    ...(key ? { key } : {}),
    children
  };
}

function lowerChildren(
  children: readonly unknown[],
  source: string,
  filename: string
): RenderNodeIR[] {
  const output: RenderNodeIR[] = [];

  for (const child of children) {
    const type = nodeType(child);

    if (type === "JSXText") {
      const text = property(child, "value");
      if (typeof text !== "string") continue;
      const normalized = normalizeJSXText(text);
      if (normalized) output.push({ kind: "text", value: normalized });
      continue;
    }

    if (type === "JSXExpressionContainer") {
      const expression = getExpressionFromContainer(child);
      if (isEmptyJSXExpression(expression)) continue;
      const lowered = lowerExpression(expression, source, filename);
      if (lowered) output.push(lowered);
      continue;
    }

    if (type === "JSXSpreadChild") {
      const expression = expressionIR(property(child, "expression"), source, filename);
      output.push({ kind: "dynamic-text", expression });
      continue;
    }

    if (type === "JSXElement" || type === "JSXFragment") {
      output.push(lowerNode(child, source, filename));
    }
  }

  return output;
}

function lowerNode(node: unknown, source: string, filename: string): RenderNodeIR {
  const type = nodeType(node);

  if (type === "JSXElement") return lowerElement(node, source, filename);

  if (type === "JSXFragment") {
    return {
      kind: "fragment",
      children: lowerChildren(array(property(node, "children")), source, filename)
    };
  }

  const expression = lowerExpression(node, source, filename);
  if (expression) return expression;

  throw new SyntaxError("[Vynn compiler] Unsupported JSX expression in " + filename + ".");
}

/** Lowers one JSX expression (or a JSX-producing conditional/map) into Render IR. */
export function lowerJSXNodeToIR(
  node: unknown,
  source: string,
  filename = "module.tsx"
) {
  return optimizeRenderProgram(
    createRenderProgram(lowerNode(node, source, filename), filename)
  );
}

/**
 * Convenience frontend for single-component fixtures and compiler tests.
 * Full module lowering will use the same lowerJSXNodeToIR pass after scope analysis.
 */
export function compileJSXToIR(
  source: string,
  filename = "module.tsx",
  language?: VynnSourceLanguage
) {
  const parsed = parseVynnSource(source, filename, language);
  const root = findJSXExpression(parsed.ast);

  if (!root) {
    throw new SyntaxError("[Vynn compiler] No JSX render expression found in " + filename + ".");
  }

  return lowerJSXNodeToIR(root, source, filename);
}
