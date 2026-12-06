import { describe, expect, it } from "vitest";

import { isJSXElement, isJSXAttribute, getJSXAttributeName } from "../../src/ast.ts";
import { analyzeModule } from "../../src/compiler/analyze.ts";
import { parseVynnModule } from "../../src/compiler/parse.ts";
import type { Node, NodeOfType } from "../../src/ast.ts";

function collectElements(
  node: Node,
  output: NodeOfType<"JSXElement">[] = [],
): NodeOfType<"JSXElement">[] {
  if (isJSXElement(node)) output.push(node);
  for (const key of Object.keys(node)) {
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === "object" && "type" in child) {
          collectElements(child as Node, output);
        }
      }
    } else if (value && typeof value === "object" && "type" in value) {
      collectElements(value as Node, output);
    }
  }
  return output;
}

describe("module analysis", () => {
  it("collects JSX, JavaScript names, and keyed attributes in one pass", () => {
    const parsed = parseVynnModule(
      `function Page() {
        return items.map((item) => <li key={item.id}>{item.name}</li>);
      }`,
      "analysis.tsx",
    );
    const analysis = analyzeModule(parsed.program);
    const elements = collectElements(parsed.program);
    const keyed = elements.flatMap((element) =>
      element.openingElement.attributes.filter((attribute) =>
        isJSXAttribute(attribute) && getJSXAttributeName(attribute.name) === "key"
      )
    );

    expect(analysis.hasJSX).toBe(true);
    expect(analysis.jsxElementCount).toBe(1);
    expect(analysis.jsxFragmentCount).toBe(0);
    expect(analysis.usedNames.has("Page")).toBe(true);
    expect(analysis.usedNames.has("item")).toBe(true);
    expect(keyed).toHaveLength(1);
    expect(analysis.keyedAttributes.has(keyed[0]!)).toBe(true);
  });

  it("tracks SVG descendants while switching back to HTML inside foreignObject", () => {
    const parsed = parseVynnModule(
      "<svg><g><circle /></g><foreignObject><div /></foreignObject></svg>",
      "namespace.tsx",
    );
    const analysis = analyzeModule(parsed.program);
    const elements = collectElements(parsed.program);

    expect(elements).toHaveLength(5);
    expect(elements.filter((element) => analysis.svgDescendants.has(element))).toHaveLength(4);
  });

  it("tracks document-head metadata inside nested components", () => {
    const parsed = parseVynnModule(
      "<html><head><title>Page</title><Meta><title>Nested</title></Meta></head><body /></html>",
      "document.tsx",
    );
    const analysis = analyzeModule(parsed.program);
    const elements = collectElements(parsed.program);
    const titleElements = elements.filter((element) =>
      isJSXElement(element) && element.openingElement.name.type === "JSXIdentifier" &&
      element.openingElement.name.name === "title"
    );

    const headElements = elements.filter((element) => analysis.documentHeadElements.has(element));

    expect(headElements).toHaveLength(1);
    expect(headElements[0]?.openingElement.name.type).toBe("JSXIdentifier");
    expect(titleElements).toHaveLength(2);
    expect(analysis.documentHeadContentElements.has(titleElements[0]!)).toBe(true);
    expect(analysis.documentHeadContentElements.has(titleElements[1]!)).toBe(true);
  });
});
