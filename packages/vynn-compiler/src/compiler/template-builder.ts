import type { ExpressionNode, Node } from "../ast.ts";
import {
  getJSXAttributeName,
  getJSXIdentifierName,
  isComponentElement,
  isExpression,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXIdentifier,
  isJSXSpreadAttribute,
  isJSXText,
  isLiteralString,
  isType,
  normalizeJSXText,
} from "../ast.ts";
import { optimizeTemplateIR } from "./optimize.ts";
import type {
  TemplateAttributeIR,
  TemplateElementIR,
  TemplateIR,
  TemplateNodeIR,
  TemplateRootIR,
} from "./template-ir.ts";

type Namespace = "html" | "svg" | "mathml";

function isFragmentElement(node: Node): boolean {
  return isJSXElement(node) && isJSXIdentifier(node.openingElement.name) &&
    node.openingElement.name.name === "Fragment";
}

function keyExpression(node: Node): ExpressionNode | undefined {
  if (!isJSXElement(node)) return undefined;
  for (const attribute of node.openingElement.attributes) {
    if (!isJSXAttribute(attribute) || getJSXAttributeName(attribute.name) !== "key") continue;
    if (isJSXExpressionContainer(attribute.value)) {
      return isJSXEmptyExpression(attribute.value.expression) ||
        !isExpression(attribute.value.expression)
        ? undefined
        : attribute.value.expression;
    }
    if (isLiteralString(attribute.value)) return attribute.value as ExpressionNode;
  }
  return undefined;
}

function eventAttribute(name: string): { name: string; capture: boolean } | undefined {
  if (name.length <= 2 || !name.startsWith("on") || name[2] !== name[2].toUpperCase()) {
    return undefined;
  }
  const capture = name.endsWith("Capture");
  const event = name.slice(2, capture ? -7 : undefined).toLowerCase();
  if (!event) return undefined;
  return { name: event === "doubleclick" ? "dblclick" : event, capture };
}

function primitiveExpression(
  expression: ExpressionNode,
): string | number | boolean | null | undefined {
  if (!isType(expression, "Literal")) return undefined;
  const value = expression.value;
  return value === null || typeof value === "string" ||
    typeof value === "number" || typeof value === "boolean"
    ? value
    : undefined;
}

function buildAttributes(node: Node): TemplateAttributeIR[] {
  if (!isJSXElement(node)) return [];
  const attributes: TemplateAttributeIR[] = [];

  for (const attribute of node.openingElement.attributes) {
    if (isJSXSpreadAttribute(attribute)) {
      attributes.push({
        kind: "spread",
        expression: attribute.argument as ExpressionNode,
        source: attribute,
      });
      continue;
    }
    if (!isJSXAttribute(attribute)) continue;

    const name = getJSXAttributeName(attribute.name);
    if (name === "key") continue;

    // Refs and events are runtime bindings even when their JSX value is a
    // string literal. They must never become static HTML attributes.
    if (name === "ref") {
      if (
        isJSXExpressionContainer(attribute.value) &&
        !isJSXEmptyExpression(attribute.value.expression) &&
        isExpression(attribute.value.expression)
      ) {
        attributes.push({ kind: "ref", expression: attribute.value.expression, source: attribute });
      }
      continue;
    }

    const event = eventAttribute(name);
    if (event) {
      if (
        isJSXExpressionContainer(attribute.value) &&
        !isJSXEmptyExpression(attribute.value.expression) &&
        isExpression(attribute.value.expression)
      ) {
        attributes.push({
          kind: "event",
          name: event.name,
          capture: event.capture,
          expression: attribute.value.expression,
          source: attribute,
        });
      }
      continue;
    }

    if (attribute.value === null) {
      attributes.push({ kind: "static", name, value: true });
      continue;
    }
    if (isLiteralString(attribute.value)) {
      attributes.push({ kind: "static", name, value: attribute.value.value });
      continue;
    }
    if (
      !isJSXExpressionContainer(attribute.value) ||
      isJSXEmptyExpression(attribute.value.expression) ||
      !isExpression(attribute.value.expression)
    ) continue;

    const expression = attribute.value.expression;
    const literal = primitiveExpression(expression);
    if (literal === null) continue;
    if (literal !== undefined) {
      attributes.push({ kind: "static", name, value: literal });
      continue;
    }
    attributes.push({ kind: "dynamic", name, expression, source: attribute });
  }
  return attributes;
}

function buildNode(
  node: Node,
  namespace: Namespace,
  isFragment: (node: Node) => boolean = isFragmentElement,
  namespaceOf: (node: Node) => Namespace | undefined = () => undefined,
): TemplateNodeIR | undefined {
  if (isJSXText(node)) {
    return { kind: "text", value: normalizeJSXText(node.value), source: node };
  }

  if (isJSXExpressionContainer(node)) {
    const expression = node.expression;
    if (isJSXEmptyExpression(expression) || !isExpression(expression)) return undefined;
    const literal = primitiveExpression(expression);
    if (typeof literal === "string" || typeof literal === "number") {
      return {
        kind: "text",
        value: String(literal),
        preserveEmpty: literal === "",
        source: node,
      };
    }
    if (typeof literal === "boolean" || literal === null) return undefined;
    return { kind: "expression", expression, source: node };
  }

  if (isJSXFragment(node)) {
    return {
      kind: "fragment",
      children: node.children
        .map((child) => buildNode(child, namespace, isFragment, namespaceOf))
        .filter((child): child is TemplateNodeIR => child !== undefined),
      source: node,
    };
  }

  if (!isJSXElement(node)) return undefined;

  if (isFragment(node)) {
    return {
      kind: "fragment",
      children: node.children
        .map((child) => buildNode(child, namespace, isFragment, namespaceOf))
        .filter((child): child is TemplateNodeIR => child !== undefined),
      key: keyExpression(node),
      source: node,
    };
  }

  const attributes = buildAttributes(node);
  if (isComponentElement(node)) {
    return {
      kind: "component",
      tag: node.openingElement.name,
      attributes,
      children: node.children
        .map((child) => buildNode(child, namespace, isFragment, namespaceOf))
        .filter((child): child is TemplateNodeIR => child !== undefined),
      key: keyExpression(node),
      source: node,
    };
  }

  const tag = getJSXIdentifierName(node.openingElement.name);
  const inheritedNamespace = namespaceOf(node) ?? namespace;
  const ownNamespace: Namespace =
    tag.toLowerCase() === "svg" ? "svg" :
      tag.toLowerCase() === "math" ? "mathml" : inheritedNamespace;
  const childNamespace: Namespace =
    ownNamespace === "svg" && tag.toLowerCase() === "foreignobject" ? "html" : ownNamespace;

  return {
    kind: "element",
    tag,
    namespace: ownNamespace,
    attributes,
    children: node.children
      .map((child) => buildNode(child, childNamespace, isFragment, namespaceOf))
      .filter((child): child is TemplateNodeIR => child !== undefined),
    key: keyExpression(node),
    source: node,
  } satisfies TemplateElementIR;
}

/** Convert one JSX root into compiler-owned IR before any JSX AST mutation. */
export function buildTemplateIR(
  node: Node,
  isFragment: (node: Node) => boolean = isFragmentElement,
  namespaceOf: (node: Node) => Namespace | undefined = () => undefined,
): TemplateIR | null {
  const built = buildNode(node, "html", isFragment, namespaceOf);
  if (!built) return null;

  let root: TemplateRootIR;
  if (built.kind === "element") {
    root = { kind: "element", node: built };
  } else if (built.kind === "fragment") {
    root = { kind: "fragment", children: built.children, key: built.key };
  } else {
    root = { kind: "fragment", children: [built] };
  }

  return optimizeTemplateIR({
    root,
    bindings: [],
    source: node,
    static: false,
    shapeKey: "",
  });
}
