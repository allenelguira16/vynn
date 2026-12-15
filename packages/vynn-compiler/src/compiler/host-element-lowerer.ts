import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import type { TemplateInsertBatchContext } from "./template-lowerer.ts";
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
  | "$insert"
  | "$append";

export type HostElementLowererOptions = {
  templateStatements: Node[];
  templateFactories: Map<string, NodeOfType<"Identifier">>;
  jsxKeyAttributes: WeakSet<object>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: HostElementRuntimeHelperName): NodeOfType<"Identifier">;
  getJSXIdentifierName(name: Node): string;
  transformEmbeddedExpression(expression: ExpressionNode, allocator: HostElementLowererAllocator): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: HostElementLowererAllocator): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: HostElementLowererAllocator,
    outerStatements?: Node[],
    batchContext?: TemplateInsertBatchContext,
  ): ExpressionNode;
  createTemplateBatchContext(): TemplateInsertBatchContext;
  flushTemplateBatchContext(context: TemplateInsertBatchContext, statements: Node[]): void;
  transformFragment(fragment: NodeOfType<"JSXFragment">, allocator: HostElementLowererAllocator, dynamicExpressions: boolean): ExpressionNode;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isDynamicExpression(expression: Node): boolean;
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
    batchContext?: TemplateInsertBatchContext,
  ): NodeOfType<"Identifier"> {
    const ownsBatchContext = batchContext === undefined;
    const sharedBatchContext = batchContext ?? this.options.createTemplateBatchContext();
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
    this.transformElementChildren(
      node.children,
      elementId,
      statements,
      allocator,
      sharedBatchContext,
    );

    if (ownsBatchContext) {
      this.options.flushTemplateBatchContext(sharedBatchContext, statements);
    }

    return elementId;
  }

  private transformElementChildren(
    children: Node[],
    elementId: Node,
    statements: Node[],
    allocator: HostElementLowererAllocator,
    batchContext: TemplateInsertBatchContext,
  ): void {
    for (let childIndex = 0; childIndex < children.length; childIndex++) {
      const child = children[childIndex]!;
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text)
          statements.push(
            expressionStatement(this.createInsert(elementId, stringLiteral(text))),
          );
        continue;
      }
      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) continue;
        const childExpression = isStringLiteral(expression)
          ? stringLiteral(expression.value)
          : this.options.transformEmbeddedExpression(expression, allocator);

        if (
          !this.hasLaterRenderableChild(children, childIndex) &&
          !isStringLiteral(expression) &&
          !isNumericLiteral(expression) &&
          this.isBatchableScalarExpression(expression)
        ) {
          batchContext.slots.push({
            element: elementId as NodeOfType<"Identifier">,
            slotId: null,
            expression: childExpression,
          });
        } else {
          statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
        }
        continue;
      }
      if (isJSXElement(child)) {
        if (isComponentElement(child)) {
          const childExpression = this.options.createComponentCall(child, allocator);
          statements.push(expressionStatement(this.createInsert(elementId, childExpression)));
        } else {
          // Intrinsic elements are constructed exactly once by this parent
          // render. Their own bindings already attach to the active Owner, so
          // a second render-range computation around the element is redundant.
          const childExpression = this.options.createElement(
            child,
            allocator,
            statements,
            batchContext,
          );
          statements.push(
            expressionStatement(
              callExpression(this.options.getRuntimeHelper("$append"), [elementId, childExpression]),
            ),
          );
        }
        continue;
      }
      if (isJSXFragment(child)) {
        const fragment = this.options.transformFragment(child, allocator, false);
        statements.push(expressionStatement(this.createInsert(elementId, fragment)));
      }
    }
  }


  private hasLaterRenderableChild(children: Node[], index: number): boolean {
    for (let siblingIndex = index + 1; siblingIndex < children.length; siblingIndex++) {
      const sibling = children[siblingIndex]!;

      if (isJSXText(sibling)) {
        if (normalizeJSXText(sibling.value)) return true;
        continue;
      }

      if (isJSXExpressionContainer(sibling)) {
        const expression = sibling.expression;
        if (!isJSXEmptyExpression(expression) && isExpression(expression)) return true;
        continue;
      }

      if (isJSXElement(sibling) || isJSXFragment(sibling)) return true;
    }

    return false;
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

  /**
   * A child expression needs an isolated render Owner only when evaluating it
   * can create lifecycle work. Plain property reads, arithmetic, and literals
   * can run in the parent Owner; their reactive render effect supplies the
   * subscription boundary.
   */
  isBatchableScalarExpression(expression: Node): boolean {
    return !this.requiresRenderOwner(expression);
  }

  private requiresRenderOwner(expression: Node): boolean {
    let requiresOwner = false;

    const visit = (node: Node): void => {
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
      this.options.isDynamicExpression(expression)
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
