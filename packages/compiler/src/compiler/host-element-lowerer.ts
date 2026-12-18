import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  assignmentExpression,
  binaryExpression,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  expressionStatement,
  forEachChild,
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

export type HostElementLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type HostElementRuntimeHelperName =
  | "$template"
  | "$spread"
  | "$attr"
  | "$on"
  | "$insert";

export type HostElementLowererOptions = {
  templateStatements: Node[];
  templateFactories: Map<string, NodeOfType<"Identifier">>;
  jsxKeyAttributes: WeakSet<object>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: HostElementRuntimeHelperName): NodeOfType<"Identifier">;
  getJSXIdentifierName(name: Node): string;
  transformEmbeddedExpression(expression: ExpressionNode, allocator: HostElementLowererAllocator): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: HostElementLowererAllocator): ExpressionNode;
  createElement(node: NodeOfType<"JSXElement">, allocator: HostElementLowererAllocator): ExpressionNode;
  transformFragment(fragment: NodeOfType<"JSXFragment">, allocator: HostElementLowererAllocator, dynamicExpressions: boolean): ExpressionNode;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isNodesExpression(expression: Node): boolean;
};

/**
 * Lowers intrinsic host JSX into template instances and ordered DOM setup.
 * It owns host attributes, refs, events, spread bindings, and child insertion.
 * Component construction and expression transformation remain injected.
 */
export class HostElementLowerer {
  constructor(private readonly options: HostElementLowererOptions) {}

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
      ? `<${tagName}>`
      : `<${tagName}></${tagName}>`;
  }

  createElementStatements(
    node: NodeOfType<"JSXElement">,
    statements: Node[],
    allocator: HostElementLowererAllocator,
  ): NodeOfType<"Identifier"> {
    const tagName = this.options.getJSXIdentifierName(node.openingElement.name);
    const elementId = allocator.nextElement();

    const markup = this.createElementTemplateMarkup(tagName);
    const existingTemplate = this.options.templateFactories.get(markup);
    const templateName = existingTemplate ?? this.options.generateUidIdentifier("tmpl");

    if (!existingTemplate) {
      this.options.templateStatements.push(
        variableDeclaration("const", [
          variableDeclarator(
            templateName,
            callExpression(this.options.getRuntimeHelper("$template"), [stringLiteral(markup)]),
          ),
        ]),
      );
      this.options.templateFactories.set(markup, templateName);
    }

    statements.push(
      variableDeclaration("const", [
        variableDeclarator(elementId, callExpression(cloneNode(templateName), [])),
      ]),
    );

    this.transformAttributes(node.openingElement, elementId, statements, allocator);
    this.transformElementChildren(node.children, elementId, statements, allocator);

    return elementId;
  }

  private transformElementChildren(
    children: Node[],
    elementId: Node,
    statements: Node[],
    allocator: HostElementLowererAllocator,
  ): void {
    const transformChild = (child: Node): void => {
      // A fragment is only a grouping construct. Lower its children directly
      // into this parent so each child gets its own insertion slot.
      if (isJSXFragment(child)) {
        for (const nestedChild of child.children) transformChild(nestedChild);
        return;
      }

      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) {
          statements.push(
            expressionStatement(this.createInsert(elementId, stringLiteral(text))),
          );
        }
        return;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) return;

        const childExpression = isStringLiteral(expression)
          ? stringLiteral(expression.value)
          : this.options.transformEmbeddedExpression(expression, allocator);

        statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
        return;
      }

      if (isJSXElement(child)) {
        const childExpression = isComponentElement(child)
          ? this.options.createComponentCall(child, allocator)
          : this.options.createElement(child, allocator);

        statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
      }
    };

    for (const child of children) transformChild(child);
  }


  private transformAttributes(
    opening: NodeOfType<"JSXOpeningElement">,
    elementId: Node,
    statements: Node[],
    allocator: HostElementLowererAllocator,
  ): void {
    for (const attribute of opening.attributes) {
      if (isJSXSpreadAttribute(attribute)) {
        statements.push(
          expressionStatement(
            this.createSpreadAttribute(
              elementId,
              this.options.transformEmbeddedExpression(attribute.argument, allocator),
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
        )
          continue;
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
              this.options.transformEmbeddedExpression(value.expression, allocator),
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
              this.options.transformEmbeddedExpression(expression, allocator),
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
          expressionStatement(this.createStaticAttribute(elementId, name, booleanLiteral(true))),
        );
      }
    }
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
    return callExpression(this.options.getRuntimeHelper("$attr"), [elementId, stringLiteral(name), value]);
  }

  createEvent(elementId: Node, event: string, expression: Node, capture = false): Node {
    const args = [elementId, stringLiteral(event), expression];
    if (capture) args.push(booleanLiteral(true));
    return callExpression(this.options.getRuntimeHelper("$on"), args);
  }



  private requiresRenderOwner(expression: Node): boolean {
    let requiresOwner = false;

    const visit = (node: Node): void => {
      // A component's children getter may produce components and lifecycle
      // registrations even though the source expression is only a member read.
      // Give that insertion slot a render generation Owner.
      if (
        (isIdentifier(node) && node.name === "children") ||
        (node.type === "MemberExpression" &&
          !node.computed &&
          isIdentifier(node.property) &&
          node.property.name === "children") ||
        (node.type === "MemberExpression" &&
          node.computed &&
          isLiteralString(node.property) &&
          node.property.value === "children")
      ) {
        requiresOwner = true;
        return;
      }

      if (
        isCallExpression(node) ||
        isArrowFunctionExpression(node) ||
        isFunctionExpression(node) ||
        node.type === "NewExpression" ||
        (isJSXElement(node) && isComponentElement(node))
      ) {
        requiresOwner = true;
        return;
      }

      forEachChild(node, visit);
    };

    visit(expression);
    return requiresOwner;
  }

  createInsert(elementId: Node, expression: Node, slotId?: string): Node {
    let child: Node;

    if (slotId !== undefined) {
      // Template slots must claim their static prefix before evaluating the
      // dynamic child. Keep helper calls such as $if() and $for() lazy; eagerly
      // evaluating them here can consume hydration nodes that belong to the
      // static content immediately preceding this slot.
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
    args.push(slotId !== undefined ? stringLiteral(slotId) : voidZero());
    args.push(booleanLiteral(this.requiresRenderOwner(expression)));
    return callExpression(this.options.getRuntimeHelper("$insert"), args);
  }

  getEventAttribute(name: string): { name: string; capture: boolean } | null {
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
}
