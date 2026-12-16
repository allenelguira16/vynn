import { childrenOf, isFunctionNode } from "./ast.ts";
import { isReferenceIdentifier, isScopeInside, resolveLexicalBinding } from "./scope-analysis.ts";
import type { AstNode, ParentInfo, ScopeAnalysis, SourceEdit } from "./types.ts";

type ServerFunctionCapture = { expression: string; alias: string; references: AstNode[] };
export type CaptureAnalysis = {
  captures: ServerFunctionCapture[];
  capturesParameter: string;
  parentByNode: WeakMap<object, ParentInfo>;
};

function isLexicalThisReference(
  node: AstNode,
  markedFunction: AstNode,
  parents: WeakMap<object, ParentInfo>,
): boolean {
  let current = parents.get(node)?.parent;

  while (current && current !== markedFunction) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return false;
    }
    current = parents.get(current)?.parent;
  }

  if (markedFunction.type !== "ArrowFunctionExpression") return false;

  // A top-level arrow has no enclosing receiver. Its lexical this is already
  // undefined in an extracted ESM server implementation, so it does not need
  // to be captured or serialized.
  current = parents.get(markedFunction)?.parent;
  while (current) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return true;
    }
    current = parents.get(current)?.parent;
  }

  return false;
}

function isRootThisReference(
  node: AstNode,
  markedFunction: AstNode,
  parents: WeakMap<object, ParentInfo>,
): boolean {
  let current = parents.get(node)?.parent;

  while (current && current !== markedFunction) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return false;
    }
    current = parents.get(current)?.parent;
  }

  return current === markedFunction && markedFunction.type !== "ArrowFunctionExpression";
}

function isReferenceInsideMarkedFunction(
  node: AstNode,
  markedFunction: AstNode,
  parents: WeakMap<object, ParentInfo>,
): boolean {
  let current: AstNode | undefined = node;

  while (current && current !== markedFunction) {
    current = parents.get(current)?.parent;
  }

  return current === markedFunction;
}

function isRootArgumentsReference(
  node: AstNode,
  markedFunction: AstNode,
  parents: WeakMap<object, ParentInfo>,
): boolean {
  let current = parents.get(node)?.parent;

  while (current && current !== markedFunction) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return false;
    }
    current = parents.get(current)?.parent;
  }

  return current === markedFunction;
}

function getUniqueIdentifier(source: string, base: string): string {
  let candidate = base;
  let suffix = 0;

  while (source.includes(candidate)) {
    candidate = base + "_" + ++suffix;
  }

  return candidate;
}

function isAssignmentTargetReference(node: AstNode, parents: WeakMap<object, ParentInfo>): boolean {
  let current = node;

  while (true) {
    const parentInfo = parents.get(current);
    if (!parentInfo) return false;

    const { parent, key } = parentInfo;

    if (
      (parent.type === "AssignmentExpression" && key === "left") ||
      (parent.type === "UpdateExpression" && key === "argument") ||
      ((parent.type === "ForInStatement" || parent.type === "ForOfStatement") && key === "left")
    ) {
      return true;
    }

    if (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") {
      return false;
    }

    if (
      (parent.type === "Property" && key === "value") ||
      (parent.type === "ObjectPattern" && key === "properties") ||
      (parent.type === "ArrayPattern" && key === "elements") ||
      (parent.type === "RestElement" && key === "argument") ||
      (parent.type === "AssignmentPattern" && key === "left") ||
      ((parent.type === "TSAsExpression" || parent.type === "TSTypeAssertion") &&
        key === "expression")
    ) {
      current = parent;
      continue;
    }

    return false;
  }
}

function isLexicalArgumentsReference(
  node: AstNode,
  markedFunction: AstNode,
  parents: WeakMap<object, ParentInfo>,
): boolean {
  let current = parents.get(node)?.parent;

  while (current && current !== markedFunction) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return false;
    }
    current = parents.get(current)?.parent;
  }

  if (markedFunction.type !== "ArrowFunctionExpression") return false;

  current = parents.get(markedFunction)?.parent;
  while (current) {
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") {
      return true;
    }
    current = parents.get(current)?.parent;
  }

  return false;
}

export function analyzeServerFunctionCaptures(
  source: string,
  markedFunction: AstNode,
  digest: string,
  scopeAnalysis: ScopeAnalysis,
): CaptureAnalysis {
  const rootScope = scopeAnalysis.scopeByNode.get(markedFunction);
  if (!rootScope) {
    throw new Error("[Vynn use server] Internal compiler error: missing function scope.");
  }

  const captureByKey = new Map<object, ServerFunctionCapture>();
  const captures: ServerFunctionCapture[] = [];
  const capturesParameter = getUniqueIdentifier(source, "__vynn_captures_" + digest);

  const addCapture = (key: object, expression: string, reference: AstNode) => {
    let capture = captureByKey.get(key);
    if (!capture) {
      const index = captures.length;
      capture = {
        expression,
        alias: getUniqueIdentifier(source, "__VYNN_CAPTURE_" + digest + "_" + index),
        references: [],
      };
      captureByKey.set(key, capture);
      captures.push(capture);
    }
    capture.references.push(reference);
  };

  const visit = (node: AstNode): void => {
    const parentInfo = scopeAnalysis.parentByNode.get(node);
    const parent = parentInfo?.parent;
    const key = parentInfo?.key;

    if (node.type === "ThisExpression") {
      if (isLexicalThisReference(node, markedFunction, scopeAnalysis.parentByNode)) {
        addCapture(markedFunction, "this", node);
      } else if (isRootThisReference(node, markedFunction, scopeAnalysis.parentByNode)) {
        throw new Error(
          "[Vynn use server] Dynamic 'this' inside a server function is not supported. Capture the receiver in an outer variable instead.",
        );
      }
    } else if (
      node.type === "Super" &&
      isReferenceInsideMarkedFunction(node, markedFunction, scopeAnalysis.parentByNode)
    ) {
      throw new Error(
        "[Vynn use server] 'super' cannot be used inside an extracted server function. Capture the required value in an outer variable instead.",
      );
    } else if (
      node.type === "Identifier" &&
      node.name === "arguments" &&
      isRootArgumentsReference(node, markedFunction, scopeAnalysis.parentByNode)
    ) {
      if (isLexicalArgumentsReference(node, markedFunction, scopeAnalysis.parentByNode)) {
        addCapture(scopeAnalysis.moduleScope, "Array.prototype.slice.call(arguments)", node);
      } else {
        throw new Error(
          "[Vynn use server] 'arguments' inside a server function is not supported. Pass the required values as named parameters.",
        );
      }
    } else if (
      node.type === "Identifier" &&
      typeof node.name === "string" &&
      isReferenceIdentifier(parent, key)
    ) {
      const binding = resolveLexicalBinding(scopeAnalysis.scopeByNode.get(node), node.name);

      if (
        binding &&
        binding.scope !== scopeAnalysis.moduleScope &&
        !isScopeInside(binding.scope, rootScope)
      ) {
        const write = isAssignmentTargetReference(node, scopeAnalysis.parentByNode);

        if (write) {
          throw new Error(
            "[Vynn use server] Captured variable '" +
              node.name +
              "' cannot be reassigned inside a server function. Pass mutable values as arguments and return the updated value.",
          );
        }

        addCapture(binding, node.name, node);
      }
    } else if (
      node.type === "JSXIdentifier" &&
      typeof node.name === "string" &&
      (((parent?.type === "JSXOpeningElement" || parent?.type === "JSXClosingElement") &&
        key === "name" &&
        /^[A-Z]/.test(node.name)) ||
        (parent?.type === "JSXMemberExpression" && key === "object"))
    ) {
      const binding = resolveLexicalBinding(scopeAnalysis.scopeByNode.get(node), node.name);

      if (
        binding &&
        binding.scope !== scopeAnalysis.moduleScope &&
        !isScopeInside(binding.scope, rootScope)
      ) {
        addCapture(binding, node.name, node);
      }
    }

    childrenOf(node, visit);
  };

  visit(markedFunction);
  return { captures, capturesParameter, parentByNode: scopeAnalysis.parentByNode };
}

export function createCaptureSourceEdits(
  analysis: CaptureAnalysis,
  sourceStart: number,
  sourceEnd: number,
  replacement: (capture: ServerFunctionCapture, index: number) => string,
): SourceEdit[] {
  const edits: SourceEdit[] = [];

  for (let index = 0; index < analysis.captures.length; index++) {
    const capture = analysis.captures[index];
    const value = replacement(capture, index);

    for (const reference of capture.references) {
      if (reference.start < sourceStart || reference.end > sourceEnd) continue;

      const parentInfo = analysis.parentByNode.get(reference);

      if (
        parentInfo?.parent.type === "Property" &&
        parentInfo.parent.shorthand &&
        parentInfo.key === "value" &&
        parentInfo.parent.start >= sourceStart &&
        parentInfo.parent.end <= sourceEnd
      ) {
        edits.push({
          start: parentInfo.parent.start - sourceStart,
          end: parentInfo.parent.end - sourceStart,
          content: String(reference.name) + ": " + value,
        });
      } else {
        edits.push({
          start: reference.start - sourceStart,
          end: reference.end - sourceStart,
          content: value,
        });
      }
    }
  }

  return edits;
}
