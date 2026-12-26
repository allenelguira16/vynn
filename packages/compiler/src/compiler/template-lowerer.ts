import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  blockStatement,
  callExpression,
  cloneNode,
  expressionStatement,
  getJSXAttributeName,
  inheritSourceLocation,
  isComponentElement,
  isExpression,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXSpreadAttribute,
  isJSXText,
  isType,
  normalizeJSXText,
  numericLiteral,
  returnStatement,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
} from "../ast.ts";

import type { TemplateSerializer } from "./template-serializer.ts";
import { createTemplatePlan } from "./render-plan.ts";

export type TemplateLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type TemplateRuntimeHelperName =
  | "$staticTemplate"
  | "$template"
  | "$finishTemplate"
  | "$templateTarget";

export type TemplateLowererOptions = {
  serializer: TemplateSerializer;
  templateStatements: Node[];
  templateFactories: Map<string, NodeOfType<"Identifier">>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: TemplateRuntimeHelperName): NodeOfType<"Identifier">;
  markPureTemplateCall(expression: ExpressionNode): void;
  transformEmbeddedExpression(
    expression: ExpressionNode,
    allocator: TemplateLowererAllocator,
  ): ExpressionNode;
  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: TemplateLowererAllocator,
  ): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: TemplateLowererAllocator,
  ): ExpressionNode;
  createInsert(elementId: Node, expression: Node, slotId?: string): Node;
  createSpreadAttribute(elementId: Node, expression: Node): Node;
  createRef(elementId: Node, expression: Node): Node[];
  getEventAttribute(name: string): { name: string; capture: boolean } | null;
  createEvent(elementId: Node, event: string, expression: Node, capture?: boolean): Node;
  createAttribute(elementId: Node, name: string, expression: Node): Node;
};

/**
 * Turns serialized templates into shared factories and instance-local setup.
 * Factory declarations are shared across component instances; DOM references
 * and binding instructions remain local to each template instantiation.
 */
export class TemplateLowerer {
  constructor(private readonly options: TemplateLowererOptions) {}

  lower(
    node: NodeOfType<"JSXElement">,
    allocator: TemplateLowererAllocator,
    outerStatements?: Node[],
  ): ExpressionNode | null {
    const serialized = this.options.serializer.serialize(node);
    if (!serialized) return null;

    const plan = createTemplatePlan(serialized);
    const { markup, bindings } = plan;
    const isDocumentTemplate = /^<(?:html|head|body|title|meta|link)(?:\s|>)/i.test(markup);
    const useStaticTemplate = plan.isStatic && !isDocumentTemplate;
    const targetPaths = plan.targets.map((target) => target.path);
    const templateKey = useStaticTemplate
      ? "static:" + markup
      : "dynamic:" + markup + ":" + JSON.stringify(targetPaths);
    const existingTemplate = this.options.templateFactories.get(templateKey);
    const templateName = existingTemplate ?? this.options.generateUidIdentifier("tmpl");
    const templateHelper = useStaticTemplate ? "$staticTemplate" : "$template";

    if (!existingTemplate) {
      const factoryCall = callExpression(this.options.getRuntimeHelper(templateHelper), [
        stringLiteral(markup),
        ...(!useStaticTemplate
          ? [
              arrayExpression(
                targetPaths.map((path) =>
                  arrayExpression(path.map((index) => numericLiteral(index))),
                ),
              ),
            ]
          : []),
      ]);
      this.options.markPureTemplateCall(factoryCall);
      this.options.templateStatements.push(
        variableDeclaration("const", [variableDeclarator(templateName, factoryCall)]),
      );
      this.options.templateFactories.set(templateKey, templateName);
    }

    if (plan.isStatic) {
      if (useStaticTemplate) {
        return inheritSourceLocation(callExpression(cloneNode(templateName), []), node);
      }

      // Full-document templates remain hydration-aware even when all of
      // their markup is static. They still need to release the hydration
      // descriptor map after the initial document nodes have been claimed.
      const statements = outerStatements ?? [];
      const root = this.options.generateUidIdentifier("root");

      statements.push(
        variableDeclaration("const", [
          variableDeclarator(root, callExpression(cloneNode(templateName), [])),
        ]),
        expressionStatement(
          callExpression(this.options.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
        ),
      );

      if (outerStatements) {
        return inheritSourceLocation(cloneNode(root), node);
      }

      statements.push(returnStatement(cloneNode(root)));

      return inheritSourceLocation(
        callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
        node,
      );
    }

    const statements = outerStatements ?? [];
    const root = this.options.generateUidIdentifier("root");

    statements.push(
      variableDeclaration("const", [
        variableDeclarator(root, callExpression(cloneNode(templateName), [])),
      ]),
    );

    const references = new Map<number, NodeOfType<"Identifier">>();
    references.set(0, root);

    // Resolve only the binding target that is needed, in authored order.
    // During hydration this preserves the incremental static-claim sequence
    // around dynamic child and async regions.
    const getReference = (targetId: number): NodeOfType<"Identifier"> => {
      const existing = references.get(targetId);
      if (existing) return existing;

      if (!plan.targets[targetId]) {
        throw new Error("[vynn compiler]: Missing template target " + targetId + ".");
      }

      const reference = allocator.nextElement();
      const lookup = callExpression(this.options.getRuntimeHelper("$templateTarget"), [
        cloneNode(root),
        numericLiteral(targetId),
      ]);

      statements.push(
        variableDeclaration("const", [variableDeclarator(reference, lookup)]),
      );
      references.set(targetId, reference);

      return reference;
    };

    for (const binding of bindings) {
      if (binding.kind === "title") {
        if (!isJSXElement(binding.source)) continue;

        const target = getReference(binding.targetId);
        const content = this.createTitleContentExpression(binding.source, allocator);
        statements.push(expressionStatement(this.options.createInsert(target, content)));
        continue;
      }

      if (binding.kind === "child") {
        let child: ExpressionNode;

        if (isJSXElement(binding.source)) {
          child = this.options.createComponentCall(binding.source, allocator);
        } else if (
          isJSXExpressionContainer(binding.source) &&
          isExpression(binding.source.expression)
        ) {
          child = this.options.transformEmbeddedExpression(binding.source.expression, allocator);
        } else {
          continue;
        }

        const parent = getReference(binding.parentTargetId);
        const slot = allocator.nextElement();

        if (!binding.slot) {
          throw new Error("[vynn compiler]: A dynamic child binding is missing its slot id.");
        }

        statements.push(
          variableDeclaration("const", [
            variableDeclarator(
              slot,
              this.options.createInsert(parent, child, binding.slot),
            ),
          ]),
        );

        continue;
      }

      const target = getReference(binding.targetId);

      if (binding.kind === "spread") {
        if (!isJSXSpreadAttribute(binding.source)) continue;

        statements.push(
          expressionStatement(
            this.options.createSpreadAttribute(
              target,
              this.options.transformEmbeddedExpression(binding.source.argument, allocator),
            ),
          ),
        );
        continue;
      }

      if (!isJSXAttribute(binding.source)) continue;

      const name = getJSXAttributeName(binding.source.name);
      const value = binding.source.value;

      if (name === "ref") {
        if (
          isJSXExpressionContainer(value) &&
          !isJSXEmptyExpression(value.expression) &&
          isExpression(value.expression)
        ) {
          statements.push(
            ...this.options.createRef(
              target,
              this.options.transformEmbeddedExpression(value.expression, allocator),
            ),
          );
        }
        continue;
      }

      const event = this.options.getEventAttribute(name);

      if (event) {
        if (isJSXExpressionContainer(value) && isExpression(value.expression)) {
          statements.push(
            expressionStatement(
              this.options.createEvent(
                target,
                event.name,
                this.options.transformEmbeddedExpression(value.expression, allocator),
                event.capture,
              ),
            ),
          );
        }
        continue;
      }

      if (isJSXExpressionContainer(value) && isExpression(value.expression)) {
        statements.push(
          expressionStatement(
            this.options.createAttribute(
              target,
              name,
              this.options.transformEmbeddedExpression(value.expression, allocator),
            ),
          ),
        );
      }
    }

    statements.push(
      expressionStatement(
        callExpression(this.options.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
      ),
    );

    if (outerStatements) {
      return inheritSourceLocation(cloneNode(root), node);
    }

    statements.push(returnStatement(cloneNode(root)));

    return inheritSourceLocation(
      callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
      node,
    );
  }

  /**
   * Compiles the complete contents of a dynamic <title> as one text binding.
   * HTML parses title contents as RCDATA, so comment anchors would become
   * visible text instead of DOM comments.
   */

  private createTitleContentExpression(
    node: NodeOfType<"JSXElement">,
    allocator: TemplateLowererAllocator,
  ): ExpressionNode {
    const children: ExpressionNode[] = [];

    const appendChild = (child: Node): void => {
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) children.push(stringLiteral(text));
        return;
      }

      if (isJSXFragment(child)) {
        for (const nested of child.children) appendChild(nested);
        return;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) return;

        if (
          isType(expression, "Literal") &&
          (typeof expression.value === "string" || typeof expression.value === "number")
        ) {
          children.push(stringLiteral(String(expression.value)));
          return;
        }

        children.push(this.options.transformEmbeddedExpression(expression, allocator));
        return;
      }

      if (isJSXElement(child)) {
        children.push(
          isComponentElement(child)
            ? this.options.createComponentCall(child, allocator)
            : this.options.createElement(child, allocator),
        );
      }
    };

    for (const child of node.children) appendChild(child);

    return arrayExpression(children);
  }
}
