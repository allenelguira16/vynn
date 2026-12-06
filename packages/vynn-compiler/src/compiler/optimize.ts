import type {
  TemplateAttributeIR,
  TemplateElementIR,
  TemplateFragmentIR,
  TemplateIR,
  TemplateNodeIR,
  TemplateRootIR,
} from "./template-ir.ts";

function isStaticNode(node: TemplateNodeIR): boolean {
  switch (node.kind) {
    case "text":
      return true;
    case "element":
      return node.attributes.every((attribute) => attribute.kind === "static") &&
        node.children.every(isStaticNode);
    case "fragment":
      return node.children.every(isStaticNode);
    case "expression":
    case "component":
      return false;
  }
}

function attributeShape(attribute: TemplateAttributeIR): unknown {
  switch (attribute.kind) {
    case "static":
      return [attribute.kind, attribute.name, attribute.value];
    case "dynamic":
      return [attribute.kind, attribute.name];
    case "event":
      return [attribute.kind, attribute.name, attribute.capture];
    case "spread":
    case "ref":
      return [attribute.kind];
  }
}

function componentTagShape(node: import("../ast.ts").Node): unknown {
  const candidate = node as unknown as Record<string, unknown>;
  if (typeof candidate.name === "string") {
    return [candidate.type, candidate.name];
  }
  if (candidate.object && candidate.property) {
    return [
      candidate.type,
      componentTagShape(candidate.object as import("../ast.ts").Node),
      componentTagShape(candidate.property as import("../ast.ts").Node),
    ];
  }
  return [candidate.type];
}

function nodeShape(node: TemplateNodeIR): unknown {
  switch (node.kind) {
    case "text":
      return ["text", node.value, node.preserveEmpty === true];
    case "expression":
      return ["expression"];
    case "component":
      return [
        "component",
        componentTagShape(node.tag),
        node.attributes.map(attributeShape),
        node.children.map(nodeShape),
      ];
    case "element":
      return [
        "element",
        node.namespace,
        node.tag,
        node.attributes.map(attributeShape),
        node.children.map(nodeShape),
      ];
    case "fragment":
      return ["fragment", node.key !== undefined, node.children.map(nodeShape)];
  }
}

function normalizeChildren(nodes: readonly TemplateNodeIR[]): TemplateNodeIR[] {
  const output: TemplateNodeIR[] = [];

  const append = (node: TemplateNodeIR): void => {
    if (node.kind === "text" && node.value.length === 0 && !node.preserveEmpty) return;

    const previous = output.at(-1);
    if (
      node.kind === "text" &&
      !node.preserveEmpty &&
      previous?.kind === "text" &&
      !previous.preserveEmpty &&
      node.value.length > 0 &&
      previous.value.length > 0
    ) {
      output[output.length - 1] = {
        kind: "text",
        value: previous.value + node.value,
        source: previous.source ?? node.source,
      };
      return;
    }

    output.push(node);
  };

  for (const original of nodes) {
    const node = original.kind === "element"
      ? { ...original, children: normalizeChildren(original.children) } satisfies TemplateElementIR
      : original.kind === "fragment"
        ? { ...original, children: normalizeChildren(original.children) } satisfies TemplateFragmentIR
        : original;

    // Flatten into the current output stream, not with Array#push(...).
    // The append function also coalesces text across the fragment boundary.
    if (node.kind === "fragment" && node.key === undefined) {
      for (const child of node.children) append(child);
      continue;
    }

    append(node);
  }

  return output;
}

function collectBindings(
  node: TemplateNodeIR,
  path: readonly number[],
  bindings: TemplateIR["bindings"],
): void {
  if (node.kind === "expression") {
    bindings.push({
      kind: "child",
      targetPath: path,
      expression: node.expression,
      source: node.source,
    });
    return;
  }

  // Components do not contribute their props or children to the host template.
  // They occupy one dynamic slot; ComponentLowerer owns their invocation.
  if (node.kind === "component") {
    bindings.push({
      kind: "child",
      targetPath: path,
      source: node.source,
      component: true,
    });
    return;
  }

  if (node.kind === "element") {
    for (const attribute of node.attributes) {
      if (attribute.kind === "static") continue;
      bindings.push({
        kind:
          attribute.kind === "dynamic"
            ? "attribute"
            : attribute.kind,
        targetPath: path,
        expression: attribute.expression,
        source: attribute.source,
        ...(attribute.kind === "dynamic" || attribute.kind === "event"
          ? { name: attribute.name }
          : {}),
        ...(attribute.kind === "event" ? { capture: attribute.capture } : {}),
      });
    }
    collectChildren(node.children, path, bindings);
  }
}

function collectChildren(
  children: readonly TemplateNodeIR[],
  parentPath: readonly number[],
  bindings: TemplateIR["bindings"],
  startIndex = 0,
): number {
  let domIndex = startIndex;
  for (const child of children) {
    if (child.kind === "fragment") {
      // Fragments do not create DOM nodes. Key metadata stays in the IR, but
      // their descendants share the current parent's DOM child index space.
      domIndex += collectChildren(child.children, parentPath, bindings, domIndex);
      continue;
    }

    collectBindings(child, [...parentPath, domIndex], bindings);
    domIndex++;
  }
  return domIndex - startIndex;
}

function collectRootBindings(root: TemplateRootIR): TemplateIR["bindings"] {
  const bindings: TemplateIR["bindings"] = [];
  if (root.kind === "element") {
    collectBindings(root.node, [], bindings);
  } else {
    collectChildren(root.children, [], bindings);
  }
  return bindings;
}

function normalizeRoot(root: TemplateRootIR): TemplateRootIR {
  if (root.kind === "element") {
    return {
      kind: "element",
      node: {
        ...root.node,
        children: normalizeChildren(root.node.children),
      },
    };
  }

  return {
    ...root,
    children: normalizeChildren(root.children),
  };
}

/** Normalize fragment/text structure and calculate staticness and structural identity. */
export function optimizeTemplateIR(template: TemplateIR): TemplateIR {
  const root = normalizeRoot(template.root);
  const bindings = collectRootBindings(root);
  const isStatic = bindings.length === 0 && (
    root.kind === "element"
      ? isStaticNode(root.node)
      : root.children.every(isStaticNode)
  );
  const shape = root.kind === "element"
    ? ["root-element", nodeShape(root.node)]
    : ["root-fragment", root.children.map(nodeShape)];
  const bindingShape = bindings.map((binding) => [
    binding.kind,
    binding.targetPath,
  ]);

  return {
    ...template,
    root,
    bindings,
    static: isStatic,
    shapeKey: JSON.stringify([shape, bindingShape]),
  };
}

/** Deduplicate compatible template shapes while preserving the first definition. */
export function deduplicateTemplateIR(
  templates: readonly TemplateIR[],
): { templates: TemplateIR[]; indexes: number[] } {
  const unique: TemplateIR[] = [];
  const indexes: number[] = [];
  const byShape = new Map<string, number>();

  for (const template of templates) {
    const optimized = optimizeTemplateIR(template);
    const existing = byShape.get(optimized.shapeKey);
    if (existing !== undefined) {
      indexes.push(existing);
      continue;
    }

    const index = unique.length;
    byShape.set(optimized.shapeKey, index);
    unique.push(optimized);
    indexes.push(index);
  }

  return { templates: unique, indexes };
}
