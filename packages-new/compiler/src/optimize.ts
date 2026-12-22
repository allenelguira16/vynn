import {
  RENDER_IR_VERSION,
  type AttributeIR,
  type ComponentNodeIR,
  type ConditionalNodeIR,
  type EachNodeIR,
  type RenderNamespace,
  type RenderNodeIR,
  type RenderProgramIR,
  type StaticTemplateIR,
  type TemplateBindingIR
} from "./ir.js";

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);

// These HTML elements have parsing modes where comment anchors are not reliable.
const rawTextElements = new Set([
  "iframe", "noembed", "noframes", "noscript", "plaintext", "script",
  "style", "textarea", "title", "xmp"
]);
const supportedRawTextElements = new Set([
  "script", "style", "textarea", "title", "xmp"
]);
const rcdataElements = new Set(["textarea", "title"]);

const mathMLTextIntegrationPoints = new Set(["mi", "mo", "mn", "ms", "mtext"]);
const mathMLTextIntegrationExceptions = new Set(["mglyph", "malignmark"]);
const svgHTMLIntegrationPoints = new Set(["foreignobject", "desc", "title"]);
const mathMLHTMLIntegrationEncodings = new Set(["text/html", "application/xhtml+xml"]);

function staticAttributeValue(
  attributes: readonly AttributeIR[],
  name: string
): string | undefined {
  const attribute = attributes.find(value =>
    value.kind === "static" && value.name.toLowerCase() === name
  );
  return attribute?.kind === "static" && attribute.value != null
    ? String(attribute.value)
    : undefined;
}

/** Resolve the parsing namespace inherited by a child in foreign content. */
function childNamespaceFor(
  tag: string,
  attributes: readonly AttributeIR[],
  namespace: RenderNamespace,
  child: RenderNodeIR
): RenderNamespace {
  const normalizedTag = tag.toLowerCase();

  if (namespace === "svg" && svgHTMLIntegrationPoints.has(normalizedTag)) {
    return "html";
  }

  if (namespace === "mathml") {
    if (mathMLTextIntegrationPoints.has(normalizedTag)) {
      if (
        child.kind === "element" &&
        mathMLTextIntegrationExceptions.has(child.tag.toLowerCase())
      ) return "mathml";
      return "html";
    }

    if (normalizedTag === "annotation-xml") {
      const encoding = staticAttributeValue(attributes, "encoding")?.trim().toLowerCase();
      if (encoding && mathMLHTMLIntegrationEncodings.has(encoding)) return "html";
    }
  }

  return namespace;
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

function normalizeAttributeName(name: string): string {
  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  if (name === "tabIndex") return "tabindex";
  if (name === "readOnly") return "readonly";
  return name;
}

function serializeStaticAttribute(attribute: AttributeIR): string | null {
  if (attribute.kind !== "static") return null;

  const name = normalizeAttributeName(attribute.name);
  const { value } = attribute;

  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name) || /^on/i.test(name)) {
    throw new TypeError("[Vynn compiler] Invalid static attribute name: " + name);
  }

  if (value == null || value === false) return "";
  if (typeof value === "boolean") return " " + name + '=""';
  return " " + name + '="' + escapeAttribute(String(value)) + '"';
}

interface SerializedNode {
  readonly markup: string;
  readonly ssrMarkup: string;
  /** Number of DOM nodes emitted at this parent's child-list level. */
  readonly count: number;
}

function normalizeChildren(node: RenderNodeIR): RenderNodeIR {
  switch (node.kind) {
    case "fragment": {
      const children: RenderNodeIR[] = [];

      for (const child of node.children) {
        const normalized = normalizeChildren(child);
        const previous = children[children.length - 1];

        if (normalized.kind === "text" && previous?.kind === "text") {
          children[children.length - 1] = {
            kind: "text",
            value: previous.value + normalized.value
          };
        } else {
          children.push(normalized);
        }
      }

      return { ...node, children };
    }

    case "element":
      return { ...node, children: node.children.map(normalizeChildren) };

    case "component":
      return { ...node, children: node.children.map(normalizeChildren) };

    case "conditional":
      return {
        ...node,
        consequent: normalizeChildren(node.consequent),
        ...(node.alternate ? { alternate: normalizeChildren(node.alternate) } : {})
      };

    case "each":
      return { ...node, body: normalizeChildren(node.body) };

    default:
      return node;
  }
}

/** Folds maximal DOM islands into templates, with stable slots for dynamic work. */
export function optimizeRenderProgram(program: RenderProgramIR): RenderProgramIR {
  if (program.version !== RENDER_IR_VERSION) {
    throw new Error("[Vynn compiler] Unsupported Render IR version: " + program.version);
  }

  const templates: StaticTemplateIR[] = [];
  const templateByKey = new Map<string, string>();
  let nextTemplateId = 0;

  const internTemplate = (
    markup: string,
    ssrMarkup: string,
    namespace: RenderNamespace,
    bindings: readonly TemplateBindingIR[]
  ): RenderNodeIR => {
    const key = namespace + "\u0000" + markup + "\u0000" + ssrMarkup;
    let templateId = templateByKey.get(key);

    if (!templateId) {
      templateId = "t" + nextTemplateId++;
      templateByKey.set(key, templateId);
      templates.push({ id: templateId, markup, ssrMarkup, namespace });
    }

    return { kind: "template", templateId, bindings };
  };

  const visit = (
    input: RenderNodeIR,
    inheritedNamespace: RenderNamespace
  ): RenderNodeIR => {
    const node = normalizeChildren(input);

    if (node.kind === "text" || node.kind === "dynamic-text" || node.kind === "template") {
      return node;
    }

    if (node.kind === "component") {
      return {
        ...node,
        props: node.props.map(prop => {
          if (prop.kind === "render") {
            return { ...prop, node: visit(prop.node, inheritedNamespace) };
          }
          if (prop.kind === "dynamic" || prop.kind === "spread") {
            return {
              ...prop,
              expression: {
                ...prop.expression,
                ...(prop.expression.jsx
                  ? {
                      jsx: prop.expression.jsx.map(embedded => ({
                        ...embedded,
                        node: visit(embedded.node, inheritedNamespace)
                      }))
                    }
                  : {})
              }
            };
          }
          return prop;
        }),
        children: node.children.map(child => visit(child, inheritedNamespace)),
        ...(node.renderProp
          ? {
              renderProp: {
                ...node.renderProp,
                body: visit(node.renderProp.body, inheritedNamespace)
              }
            }
          : {})
      };
    }

    if (node.kind === "conditional") {
      return {
        ...node,
        consequent: visit(node.consequent, inheritedNamespace),
        ...(node.alternate
          ? { alternate: visit(node.alternate, inheritedNamespace) }
          : {})
      };
    }

    if (node.kind === "each") {
      return { ...node, body: visit(node.body, inheritedNamespace) };
    }

    const bindings: TemplateBindingIR[] = [];
    let slotIndex = 0;
    let attributeIndex = 0;

    const serializeNode = (
      current: RenderNodeIR,
      namespace: RenderNamespace,
      parentPath: readonly number[],
      childIndex: number
    ): SerializedNode | null => {
      switch (current.kind) {
        case "text": {
          const text = escapeText(current.value);
          return { markup: text, ssrMarkup: text, count: 1 };
        }

        case "dynamic-text": {
          const path = [...parentPath, childIndex];
          bindings.push({
            kind: "content",
            path,
            expression: current.expression
          });
          const marker = "<!--vynn:" + slotIndex++ + "-->";
          return { markup: marker, ssrMarkup: marker, count: 1 };
        }

        case "fragment": {
          let markup = "";
          let ssrMarkup = "";
          let cursor = childIndex;

          for (const child of current.children) {
            const serialized = serializeNode(child, namespace, parentPath, cursor);
            if (!serialized) return null;
            markup += serialized.markup;
            ssrMarkup += serialized.ssrMarkup;
            cursor += serialized.count;
          }

          return { markup, ssrMarkup, count: cursor - childIndex };
        }

        case "element": {
          const elementPath = [...parentPath, childIndex];
          const elementNamespace = current.namespace ?? namespace;
          const rawTag = current.tag.toLowerCase();
          // Raw-text parsing modes apply to HTML elements, not SVG elements
          // that happen to share names such as <title> or <style>.
          const isRawText = elementNamespace === "html" && rawTextElements.has(rawTag);
          if (isRawText && !supportedRawTextElements.has(rawTag)) return null;

          let attributes = "";
          let ssrAttributes = "";

          for (const attribute of current.attributes) {
            switch (attribute.kind) {
              case "static": {
                const serialized = serializeStaticAttribute(attribute);
                if (serialized === null) return null;
                attributes += serialized;
                ssrAttributes += serialized;
                break;
              }

              case "dynamic": {
                const ssrIndex = attributeIndex++;
                bindings.push({
                  kind: "attribute",
                  elementPath,
                  name: normalizeAttributeName(attribute.name),
                  expression: attribute.expression,
                  ssrIndex,
                  ...(attribute.mode ? { mode: attribute.mode } : {})
                });
                ssrAttributes += " data-vynn-bind-attr-" + ssrIndex + "=\"\"";
                break;
              }

              case "event":
                bindings.push({
                  kind: "event",
                  elementPath,
                  name: attribute.name,
                  expression: attribute.expression
                });
                break;

              case "ref": {
                const ssrIndex = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(attribute.expression.code)
                  ? attributeIndex++
                  : undefined;
                bindings.push({
                  kind: "ref",
                  elementPath,
                  expression: attribute.expression,
                  ...(ssrIndex !== undefined ? { ssrIndex } : {})
                });
                if (ssrIndex !== undefined) {
                  ssrAttributes += " data-vynn-bind-ref-" + ssrIndex + "=\"\"";
                }
                break;
              }

              case "spread": {
                const ssrIndex = attributeIndex++;
                bindings.push({
                  kind: "spread",
                  elementPath,
                  expression: attribute.expression,
                  ssrIndex
                });
                ssrAttributes += " data-vynn-bind-spread-" + ssrIndex + "=\"\"";
                break;
              }
            }
          }

          let children = "";
          let ssrChildren = "";
          let cursor = 0;

          if (isRawText) {
            const mode = rcdataElements.has(rawTag) ? "rcdata" : "rawtext";
            const parts: import("./ir.js").RawTextPartIR[] = [];
            let hasDynamicPart = false;

            for (const child of current.children) {
              if (child.kind === "text") {
                parts.push({ kind: "static", value: child.value });
                const serialized = mode === "rcdata" ? escapeText(child.value) : child.value;
                children += serialized;
                ssrChildren += serialized;
              } else if (child.kind === "dynamic-text") {
                parts.push({ kind: "dynamic", expression: child.expression });
                hasDynamicPart = true;
              } else {
                // JSX elements and control-flow markers cannot be represented
                // inside HTML parser-sensitive text contexts.
                return null;
              }
            }

            if (hasDynamicPart) {
              const ssrIndex = attributeIndex++;
              bindings.push({
                kind: "raw-content",
                elementPath,
                parts,
                mode,
                ssrIndex
              });
              const marker = ' data-vynn-bind-raw-' + ssrIndex + '=""';
              attributes += marker;
              ssrAttributes += marker;
              // The SSR emitter outputs the complete ordered text sequence.
              ssrChildren = "";
            }
          } else {
            for (const child of current.children) {
              const childNamespace = childNamespaceFor(
                current.tag,
                current.attributes,
                elementNamespace,
                child
              );

              // A list of rows directly under <table> is parsed into an
              // implicit <tbody> by the HTML parser. Make that section
              // explicit in both the client blueprint and SSR stream so the
              // list's range anchors and dynamically-created rows share the
              // same physical parent after hydration.
              const isDirectTableRow =
                child.kind === "element" &&
                child.tag.toLowerCase() === "tr";
              const isTableRowList =
                child.kind === "each" &&
                child.body.kind === "element" &&
                child.body.tag.toLowerCase() === "tr";
              const normalizedChild =
                elementNamespace === "html" &&
                rawTag === "table" &&
                (isDirectTableRow || isTableRowList)
                  ? {
                      kind: "element" as const,
                      tag: "tbody",
                      attributes: [],
                      children: [child]
                    }
                  : child;

              const serialized = serializeNode(
                normalizedChild,
                childNamespace,
                elementPath,
                cursor
              );
              if (!serialized) return null;
              children += serialized.markup;
              ssrChildren += serialized.ssrMarkup;
              cursor += serialized.count;
            }
          }

          const open = "<" + current.tag + attributes + ">";
          const ssrOpen = "<" + current.tag + ssrAttributes + ">";
          const isVoid = voidElements.has(current.tag.toLowerCase());
          const markup = isVoid ? open : open + children + "</" + current.tag + ">";
          const ssrMarkup = isVoid ? ssrOpen : ssrOpen + ssrChildren + "</" + current.tag + ">";
          return { markup, ssrMarkup, count: 1 };
        }

        case "component": {
          const path = [...parentPath, childIndex];
          const optimized = visit(current, namespace) as ComponentNodeIR;
          const binding: TemplateBindingIR = {
            kind: "component",
            path,
            node: optimized
          };
          bindings.push(binding);
          const marker = "<!--vynn:" + slotIndex++ + "-->";
          return { markup: marker, ssrMarkup: marker, count: 1 };
        }

        case "conditional": {
          const path = [...parentPath, childIndex];
          const optimized = visit(current, namespace) as ConditionalNodeIR;
          const binding: TemplateBindingIR = {
            kind: "conditional",
            path,
            node: optimized
          };
          bindings.push(binding);
          const marker = "<!--vynn:" + slotIndex++ + "-->";
          return { markup: marker, ssrMarkup: marker, count: 1 };
        }

        case "each": {
          const path = [...parentPath, childIndex];
          const optimized = visit(current, namespace) as EachNodeIR;
          const binding: TemplateBindingIR = {
            kind: "each",
            path,
            node: optimized
          };
          bindings.push(binding);
          const marker = "<!--vynn:" + slotIndex++ + "-->";
          return { markup: marker, ssrMarkup: marker, count: 1 };
        }

        case "template":
          // A pre-optimized template is not expected inside a fresh source tree.
          return null;
      }
    };

    const rootNamespace = node.kind === "element"
      ? node.namespace ?? inheritedNamespace
      : inheritedNamespace;

    const serialized = serializeNode(node, rootNamespace, [], 0);

    if (serialized) {
      return internTemplate(serialized.markup, serialized.ssrMarkup, rootNamespace, bindings);
    }

    // Unsupported parsing contexts fall back to structural IR. Keep optimizing
    // safe sibling subtrees instead of sending the whole component to a slow path.
    if (node.kind === "fragment") {
      return {
        kind: "fragment",
        children: node.children.map(child => visit(child, inheritedNamespace))
      };
    }

    if (node.kind === "element") {
      const namespace = node.namespace ?? inheritedNamespace;

      return {
        ...node,
        children: node.children.map(child =>
          visit(
            child,
            childNamespaceFor(node.tag, node.attributes, namespace, child)
          )
        )
      };
    }

    return node;
  };

  // Every component render needs one claimable root. Static DOM roots are
  // already self-describing templates, while dynamic text, component, branch,
  // and list roots need a marker range so SSR and CSR share the same cursor
  // protocol. A transparent fragment preserves the existing DOM shape.
  const rootNeedsNoMarker =
    program.root.kind === "element" &&
    rawTextElements.has(program.root.tag.toLowerCase());
  const rootForOptimization: RenderNodeIR = rootNeedsNoMarker
    ? program.root
    : { kind: "fragment", children: [program.root] };
  const optimizedRoot: RenderNodeIR = visit(rootForOptimization, "html");

  const optimized: RenderProgramIR = {
    version: RENDER_IR_VERSION,
    filename: program.filename,
    root: optimizedRoot,
    templates
  };

  assertValidRenderProgram(optimized);
  return optimized;
}

export function assertValidRenderProgram(program: RenderProgramIR): void {
  if (program.version !== RENDER_IR_VERSION) {
    throw new Error("[Vynn compiler] Invalid Render IR version.");
  }

  const templateIds = new Set(program.templates.map(template => template.id));
  if (templateIds.size !== program.templates.length) {
    throw new Error("[Vynn compiler] Duplicate template identifier.");
  }

  const visit = (node: RenderNodeIR): void => {
    switch (node.kind) {
      case "template":
        if (!templateIds.has(node.templateId)) {
          throw new Error("[Vynn compiler] Missing template: " + node.templateId);
        }

        for (const binding of node.bindings) {
          if (
            binding.kind === "component" ||
            binding.kind === "conditional" ||
            binding.kind === "each"
          ) {
            visit(binding.node);
          }
        }
        return;

      case "element":
      case "fragment":
        for (const child of node.children) visit(child);
        return;

      case "component":
        for (const prop of node.props) {
          if (prop.kind === "render") visit(prop.node);
          else if (prop.kind === "dynamic" || prop.kind === "spread") {
            for (const embedded of prop.expression.jsx ?? []) visit(embedded.node);
          }
        }
        for (const child of node.children) visit(child);
        if (node.renderProp) visit(node.renderProp.body);
        return;

      case "conditional":
        visit(node.consequent);
        if (node.alternate) visit(node.alternate);
        return;

      case "each":
        visit(node.body);
        return;

      default:
        return;
    }
  };

  visit(program.root);
}
