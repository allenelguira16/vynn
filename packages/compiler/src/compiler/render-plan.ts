import type { Node } from "../ast.ts";
import type { TemplateBinding } from "./template-serializer.ts";

/**
 * A compiler-only representation of a host template.
 *
 * Static markup, binding expressions, and the exact nodes needed by generated
 * bindings are explicit and separate. The plan is consumed by code generators;
 * it is never shipped to or interpreted by the runtime.
 */
export interface TemplatePlan {
  readonly kind: "template";
  readonly markup: string;
  readonly targets: readonly TemplatePlanTarget[];
  readonly bindings: readonly TemplatePlanBinding[];
  readonly isStatic: boolean;
}

/** A node that generated code needs to access directly in a template instance. */
export interface TemplatePlanTarget {
  readonly id: number;
  readonly path: readonly number[];
}

interface TemplatePlanBindingBase {
  readonly kind: TemplateBinding["kind"];
  readonly targetPath: readonly number[];
  readonly source: Node;
  readonly slot?: string;
}

export interface TemplatePlanChildBinding extends TemplatePlanBindingBase {
  readonly kind: "child";
  readonly parentTargetId: number;
  readonly slot: string;
}

export interface TemplatePlanNodeBinding extends TemplatePlanBindingBase {
  readonly kind: "attribute" | "spread" | "title";
  readonly targetId: number;
}

export type TemplatePlanBinding =
  | TemplatePlanChildBinding
  | TemplatePlanNodeBinding;

export interface SerializedTemplateInput {
  readonly markup: string;
  readonly bindings: readonly TemplateBinding[];
}

function pathKey(path: readonly number[]): string {
  return path.join(".");
}

/**
 * Converts serializer output into a validated compiler plan.
 *
 * Paths are deduplicated and assigned compact IDs. Child bindings target their
 * parent element; all other bindings target the node that owns the binding.
 */
export function createTemplatePlan(input: SerializedTemplateInput): TemplatePlan {
  const targets: TemplatePlanTarget[] = [];
  const targetIds = new Map<string, number>();

  const addTarget = (path: readonly number[]): number => {
    if (!path.every((part) => Number.isInteger(part) && part >= 0)) {
      throw new Error("[vynn compiler]: Invalid template target path.");
    }

    const key = pathKey(path);
    const existing = targetIds.get(key);
    if (existing !== undefined) return existing;

    const id = targets.length;
    targetIds.set(key, id);
    targets.push({ id, path: [...path] });
    return id;
  };

  // Keep root at zero so every template instance has a deterministic root ID.
  addTarget([]);

  const bindings = input.bindings.map((binding, index): TemplatePlanBinding => {
    if (
      !Array.isArray(binding.path) ||
      !binding.path.every((part) => Number.isInteger(part) && part >= 0)
    ) {
      throw new Error(
        `[vynn compiler]: Invalid template target path for binding ${index}.`,
      );
    }

    const targetPath = [...binding.path];

    if (binding.kind === "child") {
      if (!binding.slot || binding.slot.trim().length === 0) {
        throw new Error(
          "[vynn compiler]: A dynamic child binding is missing its slot id.",
        );
      }
      if (targetPath.length === 0) {
        throw new Error(
          "[vynn compiler]: A dynamic child binding must have a parent target.",
        );
      }

      return {
        kind: "child",
        targetPath,
        source: binding.node,
        slot: binding.slot,
        parentTargetId: addTarget(targetPath.slice(0, -1)),
      };
    }

    return {
      kind: binding.kind,
      targetPath,
      source: binding.node,
      targetId: addTarget(targetPath),
      ...(binding.slot === undefined ? {} : { slot: binding.slot }),
    };
  });

  return {
    kind: "template",
    markup: input.markup,
    targets,
    bindings,
    isStatic: bindings.length === 0,
  };
}
