import { describe, expect, it } from "vitest";

import { isType, type Node } from "../../src/ast.ts";
import { TemplateFactoryRegistry } from "../../src/compiler/template-factory.ts";

describe("template factory registry", () => {
  it("hoists a compatible template factory once and marks only its initializer pure", () => {
    const statements: Node[] = [];
    let nextIdentifier = 0;
    const registry = new TemplateFactoryRegistry({
      createIdentifier: (hint) => ({
        type: "Identifier",
        name: `_${hint}${++nextIdentifier}`,
      }) as never,
      getTemplateHelper: () => ({ type: "Identifier", name: "_$template" }) as never,
      appendStatement: (statement) => statements.push(statement),
    });

    const first = registry.getOrCreate("static:<div/>", "<div/>");
    const second = registry.getOrCreate("static:<div/>", "<div/>");
    const declaration = statements[0];
    if (!declaration || !isType(declaration, "VariableDeclaration")) {
      throw new Error("Expected a hoisted template declaration");
    }
    const initializer = declaration.declarations[0]?.init;

    expect(first).toBe(second);
    expect(registry.size).toBe(1);
    expect(statements).toHaveLength(1);
    expect(isType(initializer, "CallExpression")).toBe(true);
    expect(registry.isPureCall(initializer)).toBe(true);
    expect(registry.isPureCall(first)).toBe(false);
  });

  it("keeps static, dynamic, and rootless factories distinct and records runtime metadata", () => {
    const statements: Node[] = [];
    let nextIdentifier = 0;
    const registry = new TemplateFactoryRegistry({
      createIdentifier: (hint) => ({
        type: "Identifier",
        name: `_${hint}${++nextIdentifier}`,
      }) as never,
      getTemplateHelper: () => ({ type: "Identifier", name: "_$template" }) as never,
      appendStatement: (statement) => statements.push(statement),
    });

    registry.getOrCreate("static:<p/>", "<p/>");
    registry.getOrCreate("dynamic:<p/>", "<p/>", { dynamic: true });
    registry.getOrCreate("fragment:<p/>", "<p/>", { fragment: true });
    registry.getOrCreate(
      "dynamic-fragment:<p/>",
      "<p/>",
      { dynamic: true, fragment: true },
    );

    expect(registry.size).toBe(4);
    expect(statements).toHaveLength(4);

    const optionObjects = statements.map((statement) => {
      if (!isType(statement, "VariableDeclaration")) throw new Error("Expected declaration");
      const init = statement.declarations[0]?.init;
      if (!isType(init, "CallExpression")) throw new Error("Expected template call");
      return init.arguments[1];
    });

    expect(optionObjects[0]).toBeUndefined();
    expect(optionObjects[1]).toMatchObject({
      type: "ObjectExpression",
      properties: [{ key: { name: "dynamic" }, value: { value: true } }],
    });
    expect(optionObjects[2]).toMatchObject({
      type: "ObjectExpression",
      properties: [{ key: { name: "fragment" }, value: { value: true } }],
    });
    expect(optionObjects[3]).toMatchObject({
      type: "ObjectExpression",
      properties: [
        { key: { name: "dynamic" }, value: { value: true } },
        { key: { name: "fragment" }, value: { value: true } },
      ],
    });
  });
});
