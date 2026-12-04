import { describe, expect, it } from "vitest";
import { parseSync } from "oxc-parser";

import type { Node, NodeOfType } from "../src/ast.ts";
import {
  addSourceLocations,
  findArrowReturnStatement,
  findReturnStatement,
  forEachChild,
  generatedNode,
  getJSXAttributeName,
  getJSXIdentifierName,
  getVisitorKeys,
  identifier,
  inheritSourceLocation,
  isComponentElement,
  isComponentFunctionDeclaration,
  isComponentName,
  isJSXElement,
  isNode,
  isType,
  literal,
} from "../src/ast.ts";

function parseProgram(source: string): NodeOfType<"Program"> {
  const parsed = parseSync("edge-cases.tsx", source, {
    lang: "tsx",
    sourceType: "module",
    astType: "ts",
    showSemanticErrors: false,
  });

  expect(parsed.errors.filter((error) => error.severity === "Error")).toHaveLength(0);
  return parsed.program as unknown as NodeOfType<"Program">;
}

function findNode<T extends Node>(root: Node, predicate: (value: unknown) => value is T): T {
  let found: T | undefined;
  const visit = (node: Node): void => {
    if (found) return;
    if (predicate(node)) {
      found = node;
      return;
    }
    forEachChild(node, visit);
  };
  visit(root);
  if (!found) throw new Error("Expected the AST node to exist.");
  return found;
}

describe("compiler AST edge cases", () => {
  it("handles unknown node types without visitor keys", () => {
    const unknown = generatedNode({ type: "VynnExtensionNode" }) as Node;

    expect(isNode(unknown)).toBe(true);
    expect(getVisitorKeys(unknown)).toEqual([]);

    const visited: Node[] = [];
    forEachChild(unknown, (child) => visited.push(child));
    expect(visited).toEqual([]);
  });

  it("skips null array holes while traversing JSX expressions", () => {
    const program = parseProgram("const items = [<span />, , <strong />];");
    const array = findNode(program, (node): node is NodeOfType<"ArrayExpression"> =>
      isType(node, "ArrayExpression"),
    );
    const children: Node[] = [];

    forEachChild(array, (child) => children.push(child));

    expect(children).toHaveLength(2);
    expect(children.every((child) => isNode(child))).toBe(true);
  });

  it("distinguishes component names and member-expression component elements", () => {
    const program = parseProgram("const view = <><div /><UI.Card /></>;");
    const elements: NodeOfType<"JSXElement">[] = [];
    const visit = (node: Node): void => {
      if (isJSXElement(node)) elements.push(node);
      forEachChild(node, visit);
    };
    visit(program);

    expect(isComponentName("Card")).toBe(true);
    expect(isComponentName("card")).toBe(false);
    expect(elements).toHaveLength(2);
    expect(isComponentElement(elements[0])).toBe(false);
    expect(isComponentElement(elements[1])).toBe(true);
  });

  it("rejects namespaced JSX tags and unsupported attribute names", () => {
    const namespaced = findNode(parseProgram("const view = <svg:path />;"), isJSXElement);

    expect(() => getJSXIdentifierName(namespaced.openingElement.name)).toThrow(
      "Vynn does not support namespaced JSX tag names.",
    );
    expect(() => getJSXAttributeName(literal("invalid"))).toThrow(
      "Vynn encountered an unsupported JSX attribute name.",
    );
  });

  it("recognizes component declarations only for capitalized function initializers", () => {
    const source = [
      "const Card = () => null;",
      "const lower = () => null;",
      "const Value = 1;",
    ].join("\n");
    const program = parseProgram(source);
    const declarations = program.body.filter((node) => isType(node, "VariableDeclaration"));

    expect(isComponentFunctionDeclaration(declarations[0].declarations[0])).toBe(true);
    expect(isComponentFunctionDeclaration(declarations[1].declarations[0])).toBe(false);
    expect(isComponentFunctionDeclaration(declarations[2].declarations[0])).toBe(false);
  });

  it("finds block returns while leaving concise arrows and return-free bodies alone", () => {
    const source = [
      "function render() { const value = 1; return value; }",
      "function empty() { const value = 2; }",
      "const concise = () => 3;",
      "const block = () => { return 4; };",
    ].join("\n");
    const program = parseProgram(source);
    const functions = program.body.filter((node) => isType(node, "FunctionDeclaration"));
    const variables = program.body.filter((node) => isType(node, "VariableDeclaration"));
    const concise = variables[0].declarations[0].init as NodeOfType<"ArrowFunctionExpression">;
    const block = variables[1].declarations[0].init as NodeOfType<"ArrowFunctionExpression">;

    expect(findReturnStatement(functions[0])).toMatchObject({ type: "ReturnStatement" });
    expect(findReturnStatement(functions[1])).toBeUndefined();
    expect(findReturnStatement(concise)).toBeUndefined();
    expect(findArrowReturnStatement(concise.body)).toBeUndefined();
    expect(findArrowReturnStatement(block.body)).toMatchObject({
      type: "ReturnStatement",
    });
  });

  it("preserves existing source locations and fills missing descendant locations", () => {
    const source = "const view = <main>Ready</main>;";
    const program = parseProgram(source);
    const element = findNode(program, isJSXElement);
    const existing = {
      start: { line: 10, column: 2 },
      end: { line: 10, column: 14 },
    };
    element.loc = existing;

    addSourceLocations(program, source);

    expect(element.loc).toBe(existing);
    expect(program.loc?.start.line).toBe(1);
    expect(program.loc?.end.line).toBe(1);
  });

  it("copies only source metadata that is present", () => {
    const source = identifier("source");
    source.start = 8;
    const target = identifier("target");

    inheritSourceLocation(target, source);

    expect(target.start).toBe(8);
    expect(target.end).toBeUndefined();
    expect(target.loc).toBeUndefined();
    expect(target.range).toBeUndefined();
  });
});
