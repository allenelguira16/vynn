import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  blockStatement,
  callExpression,
  cloneNode,
  expressionStatement,
  inheritSourceLocation,
  isComponentElement,
  isExpression,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXText,
  isType,
  normalizeJSXText,
  returnStatement,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
} from "../ast.ts";
import { buildTemplateIR } from "./template-builder.ts";
import { serializeDynamicTemplateIR, serializeStaticTemplateIR } from "./template-serialize.ts";
import type { TemplateBindingIR } from "./template-ir.ts";
import type { TemplateFactoryRegistry } from "./template-factory.ts";

type IdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

type TemplateRuntimeHelperName = "$child" | "$sibling" | "$finishTemplate";

type TemplateBinding = TemplateBindingIR;

export type TemplateLowererOptions = {
  svgDescendants: WeakSet<object>;
  templateFactoryRegistry: TemplateFactoryRegistry;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: TemplateRuntimeHelperName): NodeOfType<"Identifier">;
  isFragmentElement(node: Node): boolean;
  isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean;
  assertDocumentStructure(node: Node, directElementTags: readonly string[]): void;
  transformExpression(expression: ExpressionNode, allocator: IdentifierAllocator): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: IdentifierAllocator): ExpressionNode;
  createElement(node: NodeOfType<"JSXElement">, allocator: IdentifierAllocator): ExpressionNode;
  createRef(elementId: Node, expression: Node): Node[];
  createSpreadAttribute(elementId: Node, expression: Node): Node;
  createAttribute(elementId: Node, name: string, expression: Node): Node;
  createEvent(elementId: Node, event: string, expression: Node, capture?: boolean): Node;
  createInsert(elementId: Node, expression: Node, slotId?: string): Node;
};

/**
 * Serializes normalized Template IR into reusable markup and lowers its binding
 * plan into per-instance DOM navigation and runtime setup. Parser contexts that
 * cannot be represented safely are delegated to host-element construction.
 */
export class TemplateLowerer {
  private readonly svgDescendants: WeakSet<object>;
  private readonly templateFactoryRegistry: TemplateFactoryRegistry;
  private readonly componentLowerer: { createCall: TemplateLowererOptions["createComponentCall"] };
  private readonly expressionLowerer: { transform: TemplateLowererOptions["transformExpression"] };

  constructor(private readonly options: TemplateLowererOptions) {
    this.svgDescendants = options.svgDescendants;
    this.templateFactoryRegistry = options.templateFactoryRegistry;
    this.componentLowerer = { createCall: options.createComponentCall };
    this.expressionLowerer = { transform: options.transformExpression };
  }

  private generateUidIdentifier(hint: string): NodeOfType<"Identifier"> {
    return this.options.generateUidIdentifier(hint);
  }

  private getRuntimeHelper(name: TemplateRuntimeHelperName): NodeOfType<"Identifier"> {
    return this.options.getRuntimeHelper(name);
  }

  private isFragmentElement(node: Node): boolean {
    return this.options.isFragmentElement(node);
  }

  private isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean {
    return this.options.isHoistableHeadElement(node, tagName);
  }

  private createElement(node: NodeOfType<"JSXElement">, allocator: IdentifierAllocator): ExpressionNode {
    return this.options.createElement(node, allocator);
  }

  private createRef(elementId: Node, expression: Node): Node[] {
    return this.options.createRef(elementId, expression);
  }

  private createSpreadAttribute(elementId: Node, expression: Node): Node {
    return this.options.createSpreadAttribute(elementId, expression);
  }

  private createAttribute(elementId: Node, name: string, expression: Node): Node {
    return this.options.createAttribute(elementId, name, expression);
  }

  private createEvent(elementId: Node, event: string, expression: Node, capture = false): Node {
    return this.options.createEvent(elementId, event, expression, capture);
  }

  private createInsert(elementId: Node, expression: Node, slotId?: string): Node {
    return this.options.createInsert(elementId, expression, slotId);
  }

  createTemplateExpression(
    node: NodeOfType<"JSXElement"> | NodeOfType<"JSXFragment">,
    allocator: IdentifierAllocator,
    outerStatements?: Node[],
  ): ExpressionNode | null {
    // Build the normalized IR once. Static and dynamic serialization both
    // consume that representation. Unsupported parser contexts are handled by
    // the host-element lowerer, so this pass has only one template serializer.
    const templateIR = buildTemplateIR(
      node,
      (candidate) => this.isFragmentElement(candidate),
      (candidate) => this.svgDescendants.has(candidate) ? "svg" : undefined,
    );
    const staticMarkup = templateIR ? serializeStaticTemplateIR(templateIR) : null;
    let serialized: { markup: string; bindings: TemplateBinding[] } | undefined;

    if (staticMarkup !== null) {
      serialized = { markup: staticMarkup, bindings: [] };
    } else if (templateIR) {
      const fromIR = serializeDynamicTemplateIR(templateIR, {
        isHoistableHeadElement: (source, tagName) =>
          isJSXElement(source) && this.isHoistableHeadElement(source, tagName),
        assertDocumentStructure: (source, directElementTags) =>
          this.options.assertDocumentStructure(source, directElementTags),
      });
      if (fromIR) serialized = fromIR;
    }

    if (!serialized) return null;

    const { markup, bindings } = serialized;
    const isFragmentRoot = isJSXFragment(node) || this.isFragmentElement(node);
    const isDocumentTemplate =
      !isFragmentRoot && /^<(?:html|head|body|title|meta|link)(?:\s|>)/i.test(markup);
    const useStaticTemplate = bindings.length === 0 && !isDocumentTemplate;
    const templateKey =
      (isFragmentRoot ? "fragment:" : "") +
      (useStaticTemplate ? "static:" : "dynamic:") +
      markup;
    const templateName = this.templateFactoryRegistry.getOrCreate(
      templateKey,
      markup,
      {
        dynamic: !useStaticTemplate,
        fragment: isFragmentRoot,
      },
    );

    if (bindings.length === 0) {
      if (useStaticTemplate) {
        return inheritSourceLocation(callExpression(cloneNode(templateName), []), node);
      }

      // Full-document templates remain hydration-aware even when all of
      // their markup is static. They still need to release the hydration
      // descriptor map after the initial document nodes have been claimed.
      const statements = outerStatements ?? [];
      const root = this.generateUidIdentifier("root");

      statements.push(
        variableDeclaration("const", [
          variableDeclarator(root, callExpression(cloneNode(templateName), [])),
        ]),
        expressionStatement(
          callExpression(this.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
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
    const root = this.generateUidIdentifier("root");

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
      const index = path[path.length - 1];
      const reference = allocator.nextElement();

      const parent = getReference(parentPath);
      const previous = index > 0 ? getReference([...parentPath, index - 1]) : undefined;
      const navigation = previous
        ? callExpression(this.getRuntimeHelper("$sibling"), [cloneNode(previous)])
        : callExpression(this.getRuntimeHelper("$child"), [cloneNode(parent)]);

      statements.push(
        variableDeclaration("const", [variableDeclarator(reference, navigation)]),
      );
      references.set(key, reference);
      return reference;
    };

    for (const binding of bindings) {
      if (binding.kind === "title") {
        if (!isJSXElement(binding.source)) continue;

        const target = getReference([...binding.targetPath]);
        const content = this.createTitleContentExpression(binding.source, allocator);
        statements.push(expressionStatement(this.createInsert(target, content)));
        continue;
      }

      if (binding.kind === "child") {
        let child: ExpressionNode;

        if (binding.component && isJSXElement(binding.source)) {
          child = this.componentLowerer.createCall(binding.source, allocator);
        } else if (binding.expression) {
          child = this.expressionLowerer.transform(binding.expression, allocator);
        } else {
          continue;
        }

        const parent = getReference([...binding.targetPath.slice(0, -1)]);
        const slot = allocator.nextElement();

        if (!binding.slot) {
          throw new Error("[vynn compiler]: A dynamic child binding is missing its slot id.");
        }

        statements.push(
          variableDeclaration("const", [
            variableDeclarator(
              slot,
              this.createInsert(parent, child, binding.slot),
            ),
          ]),
        );
        references.set(JSON.stringify(binding.targetPath), slot);
        continue;
      }

      const target = getReference([...binding.targetPath]);

      if (binding.kind === "spread") {
        if (!binding.expression) continue;
        statements.push(
          expressionStatement(
            this.createSpreadAttribute(
              target,
              this.expressionLowerer.transform(binding.expression, allocator),
            ),
          ),
        );
        continue;
      }

      if (binding.kind === "ref") {
        if (!binding.expression) continue;
        statements.push(
          ...this.createRef(
            target,
            this.expressionLowerer.transform(binding.expression, allocator),
          ),
        );
        continue;
      }

      if (binding.kind === "event") {
        if (!binding.expression || !binding.name) continue;
        statements.push(
          expressionStatement(
            this.createEvent(
              target,
              binding.name,
              this.expressionLowerer.transform(binding.expression, allocator),
              binding.capture,
            ),
          ),
        );
        continue;
      }

      if (binding.kind === "attribute") {
        if (!binding.expression || !binding.name) continue;
        statements.push(
          expressionStatement(
            this.createAttribute(
              target,
              binding.name,
              this.expressionLowerer.transform(binding.expression, allocator),
            ),
          ),
        );
      }
    }

    statements.push(
      expressionStatement(
        callExpression(this.getRuntimeHelper("$finishTemplate"), [cloneNode(root)]),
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
    allocator: IdentifierAllocator,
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

        children.push(this.expressionLowerer.transform(expression, allocator));
        return;
      }

      if (isJSXElement(child)) {
        children.push(
          isComponentElement(child)
            ? this.componentLowerer.createCall(child, allocator)
            : this.createElement(child, allocator),
        );
      }
    };

    for (const child of node.children) appendChild(child);

    return arrayExpression(children);
  }


}