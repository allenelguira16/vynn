import { describe, expect, it } from "vitest";
import { parseSync } from "oxc-parser";

import type { Node, NodeOfType } from "../src/ast.ts";

import {
  addSourceLocations,
  arrowFunctionExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  createPositionLookup,
  findReturnStatement,
  forEachChild,
  getJSXAttributeName,
  getJSXIdentifierName,
  getNodeProperty,
  getVisitorKeys,
  identifier,
  inferLang,
  inheritSourceLocation,
  isComponentElement,
  isComponentFunctionDeclaration,
  isExpression,
  isFunctionLike,
  isIdentifier,
  isJSXElement,
  isNode,
  isNodeArray,
  isNumericLiteral,
  isObjectMethod,
  isObjectProperty,
  isType,
  literal,
  memberExpression,
  normalizeJSXText,
  objectMethod,
  objectProperty,
  programContainsJSX,
  propertyKey,
  setNodeProperty,
  stringLiteral,
  voidZero,
} from "../src/ast.ts";

function parseProgram(source: string): NodeOfType<"Program"> {
  const parsed = parseSync("fixture.tsx", source, {
    lang: "tsx",
    sourceType: "module",
    astType: "ts",
    showSemanticErrors: false,
  });

  expect(parsed.errors.filter((error) => error.severity === "Error")).toHaveLength(0);
  return parsed.program as unknown as NodeOfType<"Program">;
}

function findFirstNode<T extends Node>(
  root: Node,
  predicate: (value: unknown) => value is T,
): T {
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

describe("compiler AST helpers", () => {
  describe("node guards", () => {
    it("recognizes nodes and rejects invalid values", () => {
      expect(isNode(identifier("value"))).toBe(true);
      expect(isNode({ type: "Identifier" })).toBe(true);
      expect(isNode(null)).toBe(false);
      expect(isNode("Identifier")).toBe(false);
      expect(isNode({ name: "value" })).toBe(false);
      expect(isNode({ type: 1 })).toBe(false);
    });

    it("accepts arrays made only of nodes and null placeholders", () => {
      expect(isNodeArray([identifier("first"), null, identifier("last")])).toBe(true);
      expect(isNodeArray([])).toBe(true);
      expect(isNodeArray([identifier("first"), {}])).toBe(false);
      expect(isNodeArray("not an array")).toBe(false);
    });

    it("narrows common node types without accepting unrelated nodes", () => {
      const value = identifier("value");

      expect(isType(value, "Identifier")).toBe(true);
      expect(isIdentifier(value)).toBe(true);
      expect(isExpression(value)).toBe(true);
      expect(isType(value, "CallExpression")).toBe(false);
      expect(isFunctionLike(value)).toBe(false);
      expect(isNumericLiteral(literal(42))).toBe(true);
    });

    it("recognizes component elements and component function declarations", () => {
      const program = parseProgram(`
        const LocalComponent = () => "ready";
        const view = <LocalComponent />;
      `);
      const componentElement = findFirstNode(program, isJSXElement);
      const declaration = program.body[0] as NodeOfType<"VariableDeclaration">;
      const viewDeclaration = program.body[1] as NodeOfType<"VariableDeclaration">;

      expect(isComponentElement(componentElement)).toBe(true);
      expect(isComponentFunctionDeclaration(declaration.declarations[0])).toBe(true);
      expect(isComponentFunctionDeclaration(viewDeclaration.declarations[0])).toBe(false);
    });
  });

  describe("node factories", () => {
    it("creates literals with their original values and printable raw text", () => {
      expect(stringLiteral("hello")).toMatchObject({ type: "Literal", value: "hello", raw: '"hello"' });
      expect(literal(12)).toMatchObject({ type: "Literal", value: 12, raw: "12" });
      expect(booleanLiteral(false)).toMatchObject({ type: "Literal", value: false, raw: "false" });
      expect(literal(null)).toMatchObject({ type: "Literal", value: null, raw: "null" });
      expect(voidZero()).toMatchObject({ type: "UnaryExpression", operator: "void", prefix: true });
    });

    it("builds member and call expressions without mutating their inputs", () => {
      const object = identifier("user");
      const property = identifier("name");
      const member = memberExpression(object, property);
      const call = callExpression(member, [stringLiteral("first")]);

      expect(member).toMatchObject({
        type: "MemberExpression",
        object: { name: "user" },
        property: { name: "name" },
        computed: false,
        optional: false,
      });
      expect(call).toMatchObject({
        type: "CallExpression",
        callee: { type: "MemberExpression" },
        arguments: [{ value: "first" }],
      });
      expect(object.name).toBe("user");
      expect(property.name).toBe("name");
    });

    it("marks concise and block-bodied arrow functions correctly", () => {
      const concise = arrowFunctionExpression([], stringLiteral("value"));
      const block = arrowFunctionExpression([], blockStatement([]));

      expect(concise.expression).toBe(true);
      expect(block.expression).toBe(false);
    });

    it("creates object properties and methods with the requested kind", () => {
      const property = objectProperty(propertyKey("data-value"), stringLiteral("ready"));
      const getter = objectMethod("get", identifier("value"), [], blockStatement([]));
      const method = objectMethod("method", identifier("save"), [], blockStatement([]));

      expect(property).toMatchObject({ type: "Property", kind: "init", method: false });
      expect(isObjectProperty(property)).toBe(true);
      expect(isObjectMethod(getter)).toBe(true);
      expect(isObjectMethod(method)).toBe(true);
      expect(propertyKey("validName")).toMatchObject({ type: "Identifier", name: "validName" });
      expect(propertyKey("data-value")).toMatchObject({ type: "Literal", value: "data-value" });
    });

    it("deep-clones a node tree", () => {
      const original = callExpression(identifier("save"), [stringLiteral("draft")]);
      const copy = cloneNode(original);

      (copy.arguments[0] as NodeOfType<"Literal">).value = "published";

      expect((original.arguments[0] as NodeOfType<"Literal">).value).toBe("draft");
      expect((copy.arguments[0] as NodeOfType<"Literal">).value).toBe("published");
    });

    it("reads and updates node properties through the shared helpers", () => {
      const node = identifier("before");

      expect(getNodeProperty(node, "name")).toBe("before");
      setNodeProperty(node, "name", "after");
      expect(node.name).toBe("after");
    });
  });

  describe("AST traversal and JSX helpers", () => {
    it("uses Oxc visitor keys to visit direct children", () => {
      const program = parseProgram("const answer = call(42);");
      const children: Node[] = [];

      expect(getVisitorKeys(program)).toContain("body");
      forEachChild(program, (child) => children.push(child));

      expect(children).toHaveLength(1);
      expect(children[0].type).toBe("VariableDeclaration");
    });

    it("finds a function's direct return statement", () => {
      const program = parseProgram("function read() { const value = 1; return value; }");
      const declaration = program.body[0];

      expect(findReturnStatement(declaration)).toMatchObject({
        type: "ReturnStatement",
      });
    });

    it("reads simple JSX tag names and namespaced attribute names", () => {
      const program = parseProgram('<Widget xml:lang="en" />');
      const element = findFirstNode(program, isJSXElement);
      const names = element.openingElement.attributes.map((attribute) => {
        if (!isType(attribute, "JSXAttribute")) return "";
        return getJSXAttributeName(attribute.name);
      });

      expect(getJSXIdentifierName(element.openingElement.name)).toBe("Widget");
      expect(names).toContain("xml:lang");
    });

    it("gives a clear error for unsupported JSX tag-name forms", () => {
      const program = parseProgram("<Widget.Part />");
      const element = findFirstNode(program, isJSXElement);

      expect(() => getJSXIdentifierName(element.openingElement.name)).toThrow(
        "Vynn currently only supports simple or member-expression JSX tag names.",
      );
    });

    it("detects JSX anywhere in a program", () => {
      expect(programContainsJSX(parseProgram("const view = <main />;"))).toBe(true);
      expect(programContainsJSX(parseProgram("const answer = 42;"))).toBe(false);
    });
  });

  describe("source text and locations", () => {
    it("decodes HTML character references in JSX text", () => {
      expect(normalizeJSXText("A &amp; B")).toBe("A & B");
      expect(normalizeJSXText("&nbsp;ready")).toBe("\u00a0ready");
      expect(normalizeJSXText("1 &lt; 2")).toBe("1 < 2");
    });

    it("normalizes indentation while keeping meaningful inline whitespace", () => {
      expect(normalizeJSXText("Vynn\r\n  makes\r\n    JSX")).toBe("Vynn makes JSX");
      expect(normalizeJSXText("Vynn ")).toBe("Vynn ");
      expect(normalizeJSXText(" is a framework")).toBe(" is a framework");
      expect(normalizeJSXText("  first\n    second\n  third  ")).toBe("  first second third  ");
    });

    it("infers the parser language from common source extensions", () => {
      expect(inferLang("page.tsx")).toBe("tsx");
      expect(inferLang("page.ts")).toBe("ts");
      expect(inferLang("page.mts")).toBe("ts");
      expect(inferLang("page.cts")).toBe("ts");
      expect(inferLang("page.js")).toBe("jsx");
      expect(inferLang("page.jsx")).toBe("jsx");
      expect(inferLang("PAGE.TSX")).toBe("tsx");
    });

    it("maps source offsets to one-based lines and zero-based columns", () => {
      const positionAt = createPositionLookup("first\nsecond\nthird");

      expect(positionAt(0)).toEqual({ line: 1, column: 0 });
      expect(positionAt(3)).toEqual({ line: 1, column: 3 });
      expect(positionAt(6)).toEqual({ line: 2, column: 0 });
      expect(positionAt(14)).toEqual({ line: 3, column: 1 });
    });

    it("adds source locations to parsed nodes", () => {
      const source = "const value = 1;\nconst view = <div />;";
      const program = parseProgram(source);
      const element = findFirstNode(program, isJSXElement);

      addSourceLocations(program, source);

      expect(element.loc?.start).toMatchObject({ line: 2 });
      expect(element.loc?.end.line).toBe(2);
    });

    it("copies source offsets and location metadata to generated nodes", () => {
      const sourceNode = identifier("source");
      sourceNode.start = 4;
      sourceNode.end = 10;
      sourceNode.loc = {
        start: { line: 2, column: 0 },
        end: { line: 2, column: 6 },
      };
      sourceNode.range = [4, 10];

      const target = inheritSourceLocation(identifier("target"), sourceNode);

      expect(target).toMatchObject({
        start: 4,
        end: 10,
        loc: sourceNode.loc,
        range: [4, 10],
      });
    });
  });
});
