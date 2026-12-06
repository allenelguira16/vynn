import type { ExpressionNode, Node } from "../ast.ts";

export type TemplateAttributeIR =
  | { kind: "static"; name: string; value: string | number | boolean }
  | { kind: "dynamic"; name: string; expression: ExpressionNode; source: Node }
  | { kind: "spread"; expression: ExpressionNode; source: Node }
  | { kind: "event"; name: string; capture: boolean; expression: ExpressionNode; source: Node }
  | { kind: "ref"; expression: ExpressionNode; source: Node };

export type TemplateTextIR = { kind: "text"; value: string; preserveEmpty?: boolean; source?: Node };
export type TemplateExpressionIR = { kind: "expression"; expression: ExpressionNode; source: Node };

export type TemplateComponentIR = {
  kind: "component";
  tag: Node;
  attributes: TemplateAttributeIR[];
  children: TemplateNodeIR[];
  key?: ExpressionNode;
  source: Node;
};

export type TemplateElementIR = {
  kind: "element";
  tag: string;
  namespace: "html" | "svg" | "mathml";
  attributes: TemplateAttributeIR[];
  children: TemplateNodeIR[];
  key?: ExpressionNode;
  source: Node;
};

export type TemplateFragmentIR = {
  kind: "fragment";
  children: TemplateNodeIR[];
  /** The key belongs to the complete fragment range, never an individual root node. */
  key?: ExpressionNode;
  source?: Node;
};

export type TemplateNodeIR =
  | TemplateTextIR
  | TemplateExpressionIR
  | TemplateComponentIR
  | TemplateElementIR
  | TemplateFragmentIR;

export type TemplateRootIR =
  | { kind: "element"; node: TemplateElementIR }
  | { kind: "fragment"; children: TemplateNodeIR[]; key?: ExpressionNode };

export type TemplateBindingIR = {
  kind: "child" | "attribute" | "spread" | "event" | "ref" | "title";
  /** Path to the corresponding DOM node in the normalized template shape. */
  targetPath: readonly number[];
  /** Expression is absent for component placeholders and whole-title bindings. */
  expression?: ExpressionNode;
  source: Node;
  /** Runtime marker id for dynamic child/component slots. */
  slot?: string;
  /** Attribute or normalized event name for attribute/event bindings. */
  name?: string;
  capture?: boolean;
  /** True when a child slot represents a JSX component invocation. */
  component?: boolean;
};

export type TemplateIR = {
  root: TemplateRootIR;
  bindings: TemplateBindingIR[];
  source: Node;
  static: boolean;
  shapeKey: string;
};
