import type { Node } from "../ast.ts";
import {
  forEachChild,
  getJSXAttributeName,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXFragment,
  isJSXIdentifier,
} from "../ast.ts";

export type ModuleAnalysis = {
  hasJSX: boolean;
  usedNames: Set<string>;
  jsxElementCount: number;
  jsxFragmentCount: number;
  keyedAttributes: WeakSet<object>;
  svgDescendants: WeakSet<object>;
  documentHeadElements: WeakSet<object>;
  documentHeadContentElements: WeakSet<object>;
};

type TraversalContext = {
  parentTag: string | null;
  insideSvg: boolean;
  insideDocumentHead: boolean;
};

/** Collect module facts in one source-order AST traversal for subsequent passes. */
export function analyzeModule(program: Node): ModuleAnalysis {
  const analysis: ModuleAnalysis = {
    hasJSX: false,
    usedNames: new Set(),
    jsxElementCount: 0,
    jsxFragmentCount: 0,
    keyedAttributes: new WeakSet(),
    svgDescendants: new WeakSet(),
    documentHeadElements: new WeakSet(),
    documentHeadContentElements: new WeakSet(),
  };

  const visit = (node: Node, context: TraversalContext): void => {
    if (isIdentifier(node)) analysis.usedNames.add(node.name);

    let childContext = context;
    if (isJSXFragment(node)) {
      analysis.hasJSX = true;
      analysis.jsxFragmentCount++;
    } else if (isJSXElement(node)) {
      analysis.hasJSX = true;
      analysis.jsxElementCount++;

      const tagName = isJSXIdentifier(node.openingElement.name)
        ? node.openingElement.name.name.toLowerCase()
        : "";
      const insideSvg = context.insideSvg || tagName === "svg";
      if (insideSvg) analysis.svgDescendants.add(node);

      const isDocumentHead = tagName === "head" && context.parentTag === "html";
      const insideDocumentHead = context.insideDocumentHead || isDocumentHead;
      if (isDocumentHead) analysis.documentHeadElements.add(node);
      if (insideDocumentHead) {
        analysis.documentHeadContentElements.add(node);
      }

      for (const attribute of node.openingElement.attributes) {
        if (isJSXAttribute(attribute) && getJSXAttributeName(attribute.name) === "key") {
          analysis.keyedAttributes.add(attribute);
        }
      }

      childContext = {
        parentTag: tagName ?? "",
        insideSvg: insideSvg && tagName !== "foreignobject",
        insideDocumentHead,
      };
    }

    forEachChild(node, (child) => visit(child, childContext));
  };

  visit(program, { parentTag: null, insideSvg: false, insideDocumentHead: false });
  return analysis;
}
