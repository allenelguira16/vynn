export const RENDER_IR_VERSION = 6 as const;

export type RenderNamespace = "html" | "svg" | "mathml";

export interface EmbeddedJSXIR {
  /** Range of this JSX expression relative to its containing ExpressionIR.code. */
  readonly start: number;
  readonly end: number;
  readonly node: RenderNodeIR;
}

export interface ExpressionIR {
  /** Original source expression; the frontend owns parsing and source locations. */
  readonly code: string;
  /** JSX expressions embedded in JavaScript, lowered into the shared render IR. */
  readonly jsx?: readonly EmbeddedJSXIR[];
  /** Statically known reactive reads, when scope analysis can prove them. */
  readonly dependencies?: readonly string[];
}

export type StaticAttributeValue = string | number | boolean | null;

export interface StaticAttributeIR {
  readonly kind: "static";
  readonly name: string;
  readonly value: StaticAttributeValue;
}

export interface DynamicAttributeIR {
  readonly kind: "dynamic";
  readonly name: string;
  readonly expression: ExpressionIR;
  readonly mode?: "attribute" | "property" | "class" | "style";
}

export interface EventAttributeIR {
  readonly kind: "event";
  readonly name: string;
  readonly expression: ExpressionIR;
}

export interface RefAttributeIR {
  readonly kind: "ref";
  readonly expression: ExpressionIR;
}

export interface SpreadAttributeIR {
  readonly kind: "spread";
  readonly expression: ExpressionIR;
}

export type AttributeIR =
  | StaticAttributeIR
  | DynamicAttributeIR
  | EventAttributeIR
  | RefAttributeIR
  | SpreadAttributeIR;

export interface RenderComponentPropIR {
  readonly kind: "render";
  readonly name: string;
  readonly node: RenderNodeIR;
}

export type ComponentPropIR =
  | StaticAttributeIR
  | DynamicAttributeIR
  | SpreadAttributeIR
  | RenderComponentPropIR;

export interface TextNodeIR {
  readonly kind: "text";
  readonly value: string;
}

export interface DynamicTextNodeIR {
  readonly kind: "dynamic-text";
  readonly expression: ExpressionIR;
}

export interface FragmentNodeIR {
  readonly kind: "fragment";
  readonly children: readonly RenderNodeIR[];
}

export interface ElementNodeIR {
  readonly kind: "element";
  readonly tag: string;
  readonly namespace?: RenderNamespace;
  readonly attributes: readonly AttributeIR[];
  readonly key?: ExpressionIR;
  readonly children: readonly RenderNodeIR[];
}

export interface ComponentRenderPropIR {
  /** Original callback parameter patterns, retained as source for codegen. */
  readonly parameters: readonly string[];
  /** Renderable expression returned by the render-prop callback. */
  readonly body: RenderNodeIR;
}

export interface ComponentNodeIR {
  readonly kind: "component";
  readonly expression: ExpressionIR;
  readonly props: readonly ComponentPropIR[];
  readonly key?: ExpressionIR;
  readonly renderProp?: ComponentRenderPropIR;
  readonly children: readonly RenderNodeIR[];
}

export interface ConditionalNodeIR {
  readonly kind: "conditional";
  readonly condition: ExpressionIR;
  readonly consequent: RenderNodeIR;
  readonly alternate?: RenderNodeIR;
}

export interface EachNodeIR {
  readonly kind: "each";
  readonly source: ExpressionIR;
  readonly itemName: string;
  readonly indexName?: string;
  readonly key?: ExpressionIR;
  readonly body: RenderNodeIR;
  readonly trackItem: boolean;
  readonly trackIndex: boolean;
}

export type RawTextPartIR =
  | { readonly kind: "static"; readonly value: string }
  | { readonly kind: "dynamic"; readonly expression: ExpressionIR };

export type TemplateBindingIR =
  | {
      readonly kind: "content";
      /** Child-node path from the cloned DocumentFragment to the slot comment. */
      readonly path: readonly number[];
      readonly expression: ExpressionIR;
    }
  | {
      readonly kind: "raw-content";
      readonly elementPath: readonly number[];
      readonly parts: readonly RawTextPartIR[];
      readonly mode: "rcdata" | "rawtext";
      readonly ssrIndex: number;
    }
  | {
      readonly kind: "attribute";
      readonly elementPath: readonly number[];
      readonly name: string;
      readonly expression: ExpressionIR;
      readonly ssrIndex: number;
      readonly mode?: DynamicAttributeIR["mode"];
    }
  | {
      readonly kind: "event";
      readonly elementPath: readonly number[];
      readonly name: string;
      readonly expression: ExpressionIR;
    }
  | {
      readonly kind: "ref";
      readonly elementPath: readonly number[];
      readonly expression: ExpressionIR;
      readonly ssrIndex?: number;
    }
  | {
      readonly kind: "spread";
      readonly elementPath: readonly number[];
      readonly expression: ExpressionIR;
      readonly ssrIndex: number;
    }
  | {
      readonly kind: "component";
      readonly path: readonly number[];
      readonly node: ComponentNodeIR;
    }
  | {
      readonly kind: "conditional";
      readonly path: readonly number[];
      readonly node: ConditionalNodeIR;
    }
  | {
      readonly kind: "each";
      readonly path: readonly number[];
      readonly node: EachNodeIR;
    };

export interface TemplateNodeIR {
  readonly kind: "template";
  readonly templateId: string;
  readonly bindings: readonly TemplateBindingIR[];
}

export type RenderNodeIR =
  | TextNodeIR
  | DynamicTextNodeIR
  | FragmentNodeIR
  | ElementNodeIR
  | ComponentNodeIR
  | ConditionalNodeIR
  | EachNodeIR
  | TemplateNodeIR;

export interface StaticTemplateIR {
  readonly id: string;
  /** Client HTML plus deterministic comment anchors for dynamic child slots. */
  readonly markup: string;
  /** Server markup with NUL-delimited dynamic attribute/spread placeholders. */
  readonly ssrMarkup: string;
  readonly namespace: RenderNamespace;
}

export interface RenderProgramIR {
  readonly version: typeof RENDER_IR_VERSION;
  readonly filename: string;
  readonly root: RenderNodeIR;
  readonly templates: readonly StaticTemplateIR[];
}

export function createRenderProgram(
  root: RenderNodeIR,
  filename = "module.tsx"
): RenderProgramIR {
  return {
    version: RENDER_IR_VERSION,
    filename,
    root,
    templates: []
  };
}
