import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  blockStatement,
  generatedNode,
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
  memberExpression,
  numericLiteral,
  normalizeJSXText,
  returnStatement,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
} from "../ast.ts";

import type { TemplateSerializer } from "./template-serializer.ts";

export type TemplateLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type TemplateRuntimeHelperName =
  | "$staticTemplate"
  | "$template"
  | "$finishTemplate"
  | "$insertBatch"
  | "$sibling"
  | "$child";

export type TemplateInsertBatchSlot = {
  element: NodeOfType<"Identifier">;
  slotId: string | null;
  expression: ExpressionNode;
  identifier?: NodeOfType<"Identifier">;
};

export type TemplateInsertBatchContext = {
  slots: TemplateInsertBatchSlot[];
  roots: NodeOfType<"Identifier">[];
};

export type TemplateLowererOptions = {
  serializer: TemplateSerializer;
  templateStatements: Node[];
  templateFactories: Map<string, NodeOfType<"Identifier">>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: TemplateRuntimeHelperName): NodeOfType<"Identifier">;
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
  canBatchScalarExpression(expression: Node): boolean;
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

  createInsertBatchContext(): TemplateInsertBatchContext {
    return { slots: [], roots: [] };
  }

  flushInsertBatchContext(
    context: TemplateInsertBatchContext,
    statements: Node[],
  ): void {
    if (context.slots.length === 1) {
      const slot = context.slots[0]!;
      if (slot.identifier && slot.slotId !== null) {
        statements.push(
          variableDeclaration("const", [
            variableDeclarator(
              cloneNode(slot.identifier),
              this.options.createInsert(slot.element, slot.expression, slot.slotId),
            ),
          ]),
        );
      } else {
        statements.push(
          expressionStatement(this.options.createInsert(slot.element, slot.expression)),
        );
      }
    } else if (context.slots.length > 1) {
      const batchName = context.slots.some((slot) => slot.identifier)
        ? this.options.generateUidIdentifier("slots")
        : undefined;
      const descriptors = context.slots.map((slot) =>
        arrayExpression([
          cloneNode(slot.element),
          slot.slotId === null
            ? generatedNode({ type: "Literal", value: null, raw: "null" })
            : stringLiteral(slot.slotId),
          arrowFunctionExpression([], slot.expression),
        ]),
      );
      const batchCall = callExpression(this.options.getRuntimeHelper("$insertBatch"), [
        arrayExpression(descriptors),
      ]);

      if (batchName) {
        statements.push(
          variableDeclaration("const", [
            variableDeclarator(batchName, batchCall),
          ]),
        );
      } else {
        statements.push(expressionStatement(batchCall));
      }

      if (batchName) {
        for (let index = 0; index < context.slots.length; index++) {
          const slot = context.slots[index]!;
          if (!slot.identifier) continue;
          statements.push(
            variableDeclaration("const", [
              variableDeclarator(
                cloneNode(slot.identifier),
                memberExpression(cloneNode(batchName), numericLiteral(index), true),
              ),
            ]),
          );
        }
      }
    }

    // Claim all slot anchors before releasing any template's descriptors.
    for (const root of context.roots) {
      statements.push(
        expressionStatement(
          callExpression(this.options.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
        ),
      );
    }

    context.slots.length = 0;
    context.roots.length = 0;
  }

  lower(
    node: NodeOfType<"JSXElement">,
    allocator: TemplateLowererAllocator,
    outerStatements?: Node[],
    batchContext?: TemplateInsertBatchContext,
  ): ExpressionNode | null {
    const serialized = this.options.serializer.serialize(node);
    if (!serialized) return null;

    const { markup, bindings } = serialized;
    const isDocumentTemplate = /^<(?:html|head|body|title|meta|link)(?:\s|>)/i.test(markup);
    const useStaticTemplate = bindings.length === 0 && !isDocumentTemplate;
    const templateKey = (useStaticTemplate ? "static:" : "dynamic:") + markup;
    const existingTemplate = this.options.templateFactories.get(templateKey);
    const templateName = existingTemplate ?? this.options.generateUidIdentifier("tmpl");
    const templateHelper = useStaticTemplate ? "$staticTemplate" : "$template";

    if (!existingTemplate) {
      this.options.templateStatements.push(
        variableDeclaration("const", [
          variableDeclarator(
            templateName,
            callExpression(this.options.getRuntimeHelper(templateHelper), [stringLiteral(markup)]),
          ),
        ]),
      );
      this.options.templateFactories.set(templateKey, templateName);
    }

    if (bindings.length === 0) {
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
      );

      if (batchContext) {
        batchContext.roots.push(root);
      } else {
        statements.push(
          expressionStatement(
            callExpression(this.options.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
          ),
        );
      }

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

    const references = new Map<string, NodeOfType<"Identifier">>();
    references.set("[]", root);

    const getReference = (path: number[]): NodeOfType<"Identifier"> => {
      const key = JSON.stringify(path);
      const existing = references.get(key);
      if (existing) return existing;

      const parentPath = path.slice(0, -1);
      const parent = getReference(parentPath);
      const index = path[path.length - 1];
      const previous = index > 0 ? getReference([...parentPath, index - 1]) : undefined;
      const reference = allocator.nextElement();
      const navigation = previous
        ? callExpression(this.options.getRuntimeHelper("$sibling"), [cloneNode(previous)])
        : callExpression(this.options.getRuntimeHelper("$child"), [cloneNode(parent)]);

      statements.push(
        variableDeclaration("const", [variableDeclarator(reference, navigation)]),
      );
      references.set(key, reference);

      return reference;
    };

    const canBatchScalarBindings =
      !batchContext &&
      bindings.length > 1 &&
      bindings.every((binding) =>
        binding.kind === "child" &&
        !!binding.slot &&
        isJSXExpressionContainer(binding.node) &&
        isExpression(binding.node.expression) &&
        this.options.canBatchScalarExpression(binding.node.expression),
      );

    if (canBatchScalarBindings) {
      const batchName = this.options.generateUidIdentifier("slots");
      const descriptors = bindings.map((binding) => {
        const expression = (binding.node as NodeOfType<"JSXExpressionContainer">).expression;
        if (!isExpression(expression) || !binding.slot) {
          throw new Error("[vynn compiler]: Invalid scalar slot selected for batching.");
        }

        const parent = getReference(binding.path.slice(0, -1));
        const getter = arrowFunctionExpression(
          [],
          this.options.transformEmbeddedExpression(expression, allocator),
        );
        return arrayExpression([parent, stringLiteral(binding.slot), getter]);
      });

      statements.push(
        variableDeclaration("const", [
          variableDeclarator(
            batchName,
            callExpression(
              this.options.getRuntimeHelper("$insertBatch"),
              [arrayExpression(descriptors)],
            ),
          ),
        ]),
      );

      for (let index = 0; index < bindings.length; index++) {
        const binding = bindings[index]!;
        const slot = allocator.nextElement();
        statements.push(
          variableDeclaration("const", [
            variableDeclarator(
              slot,
              memberExpression(cloneNode(batchName), numericLiteral(index), true),
            ),
          ]),
        );
        references.set(JSON.stringify(binding.path), slot);
      }
    } else {
      for (const binding of bindings) {
      if (binding.kind === "title") {
        if (!isJSXElement(binding.node)) continue;

        const target = getReference(binding.path);
        const content = this.createTitleContentExpression(binding.node, allocator);
        statements.push(expressionStatement(this.options.createInsert(target, content)));
        continue;
      }

      if (
        batchContext &&
        binding.kind === "child" &&
        !!binding.slot &&
        isJSXExpressionContainer(binding.node) &&
        isExpression(binding.node.expression) &&
        this.options.canBatchScalarExpression(binding.node.expression)
      ) {
        const parent = getReference(binding.path.slice(0, -1));
        const slot = allocator.nextElement();
        const expression = this.options.transformEmbeddedExpression(
          binding.node.expression,
          allocator,
        );

        batchContext.slots.push({
          element: parent,
          slotId: binding.slot,
          expression,
          identifier: slot,
        });
        references.set(JSON.stringify(binding.path), slot);
        continue;
      }

      if (binding.kind === "child") {
        let child: ExpressionNode;

        if (isJSXElement(binding.node)) {
          child = this.options.createComponentCall(binding.node, allocator);
        } else if (
          isJSXExpressionContainer(binding.node) &&
          isExpression(binding.node.expression)
        ) {
          child = this.options.transformEmbeddedExpression(binding.node.expression, allocator);
        } else {
          continue;
        }

        const parent = getReference(binding.path.slice(0, -1));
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
        references.set(JSON.stringify(binding.path), slot);
        continue;
      }

      const target = getReference(binding.path);

      if (binding.kind === "spread") {
        if (!isJSXSpreadAttribute(binding.node)) continue;

        statements.push(
          expressionStatement(
            this.options.createSpreadAttribute(
              target,
              this.options.transformEmbeddedExpression(binding.node.argument, allocator),
            ),
          ),
        );
        continue;
      }

      if (!isJSXAttribute(binding.node)) continue;

      const name = getJSXAttributeName(binding.node.name);
      const value = binding.node.value;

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
    }

    if (batchContext) {
      batchContext.roots.push(root);
    } else {
      statements.push(
        expressionStatement(
          callExpression(this.options.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
        ),
      );
    }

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
