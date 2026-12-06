import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  assignmentExpression,
  binaryExpression,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  expressionStatement,
  getJSXAttributeName,
  isArrowFunctionExpression,
  isCallExpression,
  isComponentElement,
  isExpression,
  isFunctionExpression,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXSpreadAttribute,
  isJSXText,
  isLiteralString,
  isNumericLiteral,
  isStringLiteral,
  normalizeJSXText,
  stringLiteral,
  unaryExpression,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";
import type { TemplateFactoryRegistry } from "./template-factory.ts";

export type HostElementIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

type RuntimeHelperName = "$spread" | "$attr" | "$on" | "$insert";

type EventAttribute = {
  name: string;
  capture: boolean;
};

const rawTextElements = new Set([
  "script", "style", "xmp", "noembed", "noframes", "noscript",
]);

export type HostElementLowererOptions = {
  jsxKeyAttributes: WeakSet<object>;
  templateFactoryRegistry: TemplateFactoryRegistry;
  getJSXIdentifierName(name: Node): string;
  createHeadRegistration(
    node: NodeOfType<"JSXElement">,
    tagName: string,
    allocator: HostElementIdentifierAllocator,
  ): ExpressionNode | null;
  getRuntimeHelper(name: RuntimeHelperName): NodeOfType<"Identifier">;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  transformExpression(expression: ExpressionNode, allocator: HostElementIdentifierAllocator): ExpressionNode;
  createFragmentInStatements(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: HostElementIdentifierAllocator,
    statements: Node[],
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: HostElementIdentifierAllocator): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: HostElementIdentifierAllocator,
    statements?: Node[],
  ): ExpressionNode;
  isFragmentElement(node: Node): boolean;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isNodesExpression(expression: Node): boolean;
};

/**
 * Lowers host DOM creation, host attributes, and child insertion.
 *
 * Template construction and component/control-flow semantics are delegated
 * back to their owning compiler passes through the injected callbacks. This
 * keeps this pass focused on the imperative host-element fallback path.
 */
export function normalizeEventAttribute(name: string): EventAttribute | null {
  if (name.length <= 2 || !name.startsWith("on") || name[2] !== name[2].toUpperCase()) {
    return null;
  }

  const capture = name.endsWith("Capture");
  const eventName = name.slice(2, capture ? -7 : undefined).toLowerCase();
  if (!eventName) return null;

  return {
    name: eventName === "doubleclick" ? "dblclick" : eventName,
    capture,
  };
}

export class HostElementLowerer {
  constructor(private readonly options: HostElementLowererOptions) {}

  createElementStatements(
    node: NodeOfType<"JSXElement">,
    statements: Node[],
    allocator: HostElementIdentifierAllocator,
  ): NodeOfType<"Identifier"> {
    const tagName = this.options.getJSXIdentifierName(node.openingElement.name);
    if (tagName.toLowerCase() === "plaintext") {
      throw new Error(
        "[vynn]: <plaintext> is not supported because its HTML parser state consumes the rest of the document.",
      );
    }
    const elementId = allocator.nextElement();
    const headRegistration = this.options.createHeadRegistration(node, tagName, allocator);

    if (headRegistration) {
      statements.push(
        variableDeclaration("const", [variableDeclarator(elementId, headRegistration)]),
      );
      return elementId;
    }

    const markup = this.createElementTemplateMarkup(tagName);
    const templateName = this.options.templateFactoryRegistry.getOrCreate(
      "fallback:" + markup,
      markup,
      { dynamic: true },
    );

    statements.push(
      variableDeclaration("const", [
        variableDeclarator(elementId, callExpression(cloneNode(templateName), [])),
      ]),
    );

    this.transformAttributes(node.openingElement, elementId, statements, allocator);
    this.transformElementChildren(node.children, elementId, statements, allocator, tagName);

    return elementId;
  }

  transformElementChildren(
    children: Node[],
    elementId: Node,
    statements: Node[],
    allocator: HostElementIdentifierAllocator,
    parentTag?: string,
  ): void {
    if (parentTag && rawTextElements.has(parentTag.toLowerCase())) {
      this.transformRawTextChildren(children, elementId, statements, allocator, parentTag);
      return;
    }

    for (const child of children) {
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) {
          statements.push(
            expressionStatement(this.createInsert(elementId, stringLiteral(text))),
          );
        }
        continue;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) continue;
        const childExpression = isStringLiteral(expression)
          ? stringLiteral(expression.value)
          : this.options.transformExpression(expression, allocator);
        statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
        continue;
      }

      if (isJSXElement(child)) {
        const childExpression = this.options.isFragmentElement(child)
          ? this.options.createFragmentInStatements(child, allocator, statements, false)
          : isComponentElement(child)
            ? this.options.createComponentCall(child, allocator)
            : this.options.createElement(child, allocator);
        statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
        continue;
      }

      if (isJSXFragment(child)) {
        const fragment = this.options.createFragmentInStatements(child, allocator, statements, false);
        statements.push(expressionStatement(this.createInsert(elementId, fragment)));
      }
    }
  }

  private transformRawTextChildren(
    children: Node[],
    elementId: Node,
    statements: Node[],
    allocator: HostElementIdentifierAllocator,
    parentTag: string,
  ): void {
    const values: Node[] = [];

    const appendChild = (child: Node): void => {
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) values.push(stringLiteral(text));
        return;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) return;
        values.push(
          isStringLiteral(expression)
            ? stringLiteral(expression.value)
            : this.options.transformExpression(expression, allocator),
        );
        return;
      }

      if (isJSXFragment(child) || (isJSXElement(child) && this.options.isFragmentElement(child))) {
        child.children.forEach(appendChild);
        return;
      }

      if (isJSXElement(child)) {
        throw new Error(
          "[vynn]: <" + parentTag.toLowerCase() +
            "> only accepts text and expression children because its content is parsed as raw text.",
        );
      }
    };

    children.forEach(appendChild);

    if (values.length > 0) {
      statements.push(
        expressionStatement(
          this.createInsert(elementId, arrayExpression(values)),
        ),
      );
    }
  }

  transformAttributes(
    opening: NodeOfType<"JSXOpeningElement">,
    elementId: Node,
    statements: Node[],
    allocator: HostElementIdentifierAllocator,
  ): void {
    for (const attribute of opening.attributes) {
      if (isJSXSpreadAttribute(attribute)) {
        statements.push(
          expressionStatement(
            this.createSpreadAttribute(
              elementId,
              this.options.transformExpression(attribute.argument, allocator),
            ),
          ),
        );
        continue;
      }

      if (!isJSXAttribute(attribute)) continue;
      if (this.options.jsxKeyAttributes.has(attribute)) continue;
      const name = getJSXAttributeName(attribute.name);

      if (name === "ref") {
        const value = attribute.value;
        if (
          !isJSXExpressionContainer(value) ||
          isJSXEmptyExpression(value.expression) ||
          !isExpression(value.expression)
        ) {
          continue;
        }
        statements.push(...this.createRef(elementId, value.expression));
        continue;
      }

      const event = this.getEventAttribute(name);
      if (event) {
        const value = attribute.value;
        if (!isJSXExpressionContainer(value) || !isExpression(value.expression)) continue;
        statements.push(
          expressionStatement(
            this.createEvent(
              elementId,
              event.name,
              this.options.transformExpression(value.expression, allocator),
              event.capture,
            ),
          ),
        );
        continue;
      }

      if (isJSXExpressionContainer(attribute.value)) {
        const expression = attribute.value.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) continue;
        statements.push(
          expressionStatement(
            this.createAttribute(
              elementId,
              name,
              this.options.transformExpression(expression, allocator),
            ),
          ),
        );
        continue;
      }

      if (isLiteralString(attribute.value)) {
        statements.push(
          expressionStatement(this.createStaticAttribute(elementId, name, attribute.value)),
        );
        continue;
      }

      if (attribute.value === null) {
        statements.push(
          expressionStatement(
            this.createStaticAttribute(elementId, name, booleanLiteral(true)),
          ),
        );
      }
    }
  }

  getEventAttribute(name: string): EventAttribute | null {
    return normalizeEventAttribute(name);
  }

  createInsert(elementId: Node, expression: Node, slotId?: string): Node {
    let child: Node;

    if (slotId !== undefined) {
      // Claim static template content before evaluating a dynamic child slot.
      child = arrowFunctionExpression([], expression);
    } else if (
      isLiteralString(expression) ||
      isNumericLiteral(expression) ||
      this.options.isForExpression(expression) ||
      this.options.isIfExpression(expression) ||
      this.options.isNodesExpression(expression)
    ) {
      child = expression;
    } else if (
      isCallExpression(expression) &&
      expression.arguments.length === 0 &&
      isArrowFunctionExpression(expression.callee)
    ) {
      child = expression.callee;
    } else {
      child = arrowFunctionExpression([], expression);
    }

    const args = [elementId, child];
    if (slotId !== undefined) args.push(stringLiteral(slotId));
    return callExpression(this.options.getRuntimeHelper("$insert"), args);
  }

  private createElementTemplateMarkup(tagName: string): string {
    const voidTags = new Set([
      "area",
      "base",
      "br",
      "col",
      "embed",
      "hr",
      "img",
      "input",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr",
    ]);
    return voidTags.has(tagName.toLowerCase())
      ? "<" + tagName + ">"
      : "<" + tagName + "></" + tagName + ">";
  }

  createRef(elementId: Node, expression: Node): Node[] {
    if (isIdentifier(expression)) {
      return [
        expressionStatement(
          conditionalExpression(
            binaryExpression(
              "===",
              unaryExpression("typeof", cloneNode(expression)),
              stringLiteral("function"),
            ),
            callExpression(cloneNode(expression), [cloneNode(elementId)]),
            assignmentExpression("=", cloneNode(expression), cloneNode(elementId)),
          ),
        ),
      ];
    }

    if (isArrowFunctionExpression(expression) || isFunctionExpression(expression)) {
      return [expressionStatement(callExpression(expression, [cloneNode(elementId)]))];
    }

    const refIdentifier = this.options.generateUidIdentifier("ref");
    return [
      variableDeclaration("const", [variableDeclarator(refIdentifier, expression)]),
      expressionStatement(
        conditionalExpression(
          binaryExpression(
            "===",
            unaryExpression("typeof", cloneNode(refIdentifier)),
            stringLiteral("function"),
          ),
          callExpression(cloneNode(refIdentifier), [cloneNode(elementId)]),
          voidZero(),
        ),
      ),
    ];
  }

  createSpreadAttribute(elementId: Node, expression: Node): Node {
    return callExpression(this.options.getRuntimeHelper("$spread"), [
      elementId,
      arrowFunctionExpression([], expression),
    ]);
  }

  createAttribute(elementId: Node, name: string, expression: Node): Node {
    return callExpression(this.options.getRuntimeHelper("$attr"), [
      elementId,
      stringLiteral(name),
      arrowFunctionExpression([], expression),
    ]);
  }

  private createStaticAttribute(elementId: Node, name: string, value: Node): Node {
    return callExpression(this.options.getRuntimeHelper("$attr"), [
      elementId,
      stringLiteral(name),
      value,
    ]);
  }

  createEvent(elementId: Node, event: string, expression: Node, capture = false): Node {
    const args = [elementId, stringLiteral(event), expression];
    if (capture) args.push(booleanLiteral(true));
    return callExpression(this.options.getRuntimeHelper("$on"), args);
  }
}
