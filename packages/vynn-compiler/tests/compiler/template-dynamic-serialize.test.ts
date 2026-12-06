import { describe, expect, it, vi } from "vitest";

import { forEachChild, isJSXElement, isJSXFragment, isType, type Node } from "../../src/ast.ts";
import { parseVynnModule } from "../../src/compiler/parse.ts";
import { buildTemplateIR } from "../../src/compiler/template-builder.ts";
import { serializeDynamicTemplateIR } from "../../src/compiler/template-serialize.ts";

function findJSX(node: Node, predicate: (candidate: Node) => boolean): Node | undefined {
  if ((isJSXElement(node) || isJSXFragment(node)) && predicate(node)) return node;
  let result: Node | undefined;
  forEachChild(node, (child) => {
    if (!result) result = findJSX(child, predicate);
  });
  return result;
}

function findElement(source: string, name: string): Node {
  const parsed = parseVynnModule(source, "dynamic-template.tsx");
  const node = findJSX(parsed.program, (candidate) =>
    isJSXElement(candidate) &&
    isType(candidate.openingElement.name, "JSXIdentifier") &&
    candidate.openingElement.name.name === name
  );
  if (!node) throw new Error("Expected JSX element " + name);
  return node;
}

describe("dynamic Template IR serialization", () => {
  it("serializes attributes, spreads, refs, events, expressions, and components from IR", () => {
    const node = findElement(
      'function Page(props) { return <section id="static" title={props.title} {...props.attrs} ref={props.ref} onClickCapture={props.click}><span>{props.name}</span><Child label={props.label} /></section>; }',
      "section",
    );
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected template IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result).not.toBeNull();
    expect(result?.markup).toBe(
      '<section id="static"><span><!--$v0--></span><!--$v1--></section>',
    );
    expect(result?.bindings.map((binding) => binding.kind)).toEqual([
      "attribute",
      "spread",
      "ref",
      "event",
      "child",
      "child",
    ]);
    expect(result?.bindings.map((binding) => binding.targetPath)).toEqual([
      [],
      [],
      [],
      [],
      [0, 0],
      [1],
    ]);
    expect(result?.bindings[3]?.name).toBe("click");
    expect(result?.bindings[3]?.capture).toBe(true);
    expect(result?.bindings[5]?.component).toBe(true);
    expect(result?.bindings[5]?.slot).toBe("1");
  });

  it("flattens nested keyed fragments when assigning dynamic binding paths", () => {
    const node = findElement(
      'function Page(props) { return <div><Fragment key={props.id}><span>{props.name}</span><em>Hi</em></Fragment><p>Bye</p></div>; }',
      "div",
    );
    const isFragment = (candidate: Node): boolean =>
      isJSXElement(candidate) &&
      isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "Fragment";
    const ir = buildTemplateIR(node, isFragment);
    if (!ir) throw new Error("Expected template IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result?.markup).toBe(
      "<div><span><!--$v0--></span><em>Hi</em><p>Bye</p></div>",
    );
    expect(result?.bindings).toHaveLength(1);
    expect(result?.bindings[0]?.targetPath).toEqual([0, 0]);
  });

  it("serializes a dynamic root fragment child as a template slot", () => {
    const parsed = parseVynnModule(
      "function Page(props) { return <>Before {props.name} after</>; }",
      "root-fragment.tsx",
    );
    const node = findJSX(parsed.program, (candidate) => isJSXFragment(candidate));
    if (!node) throw new Error("Expected JSX fragment");
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected root fragment IR");
    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });
    expect(result?.markup).toBe("Before <!--$v0--> after");
    expect(result?.bindings).toHaveLength(1);
    expect(result?.bindings[0]?.kind).toBe("child");
    expect(result?.bindings[0]?.targetPath).toEqual([1]);
    expect(result?.bindings[0]?.slot).toBe("0");
  });

  it("lowers dynamic title contents as one RCDATA binding", () => {
    const node = findElement(
      'function Page(props) { return <html><head><title>Welcome {props.name}</title></head><body /></html>; }',
      "html",
    );
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected template IR");
    const assertDocumentStructure = vi.fn();

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure,
    });

    expect(result?.markup).toContain("<title></title>");
    expect(result?.markup).not.toContain("<!--$v0-->");
    expect(result?.bindings.map((binding) => binding.kind)).toEqual(["title"]);
    expect(result?.bindings[0]?.targetPath).toEqual([0, 0]);
    expect(assertDocumentStructure).toHaveBeenCalledOnce();
    expect(assertDocumentStructure).toHaveBeenCalledWith(
      node,
      ["head", "body"],
    );
  });

  it("omits literal boolean and null JSX children from the dynamic binding plan", () => {
    const node = findElement(
      "function Page() { return <p>{true}{null}{false}</p>; }",
      "p",
    );
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected template IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result?.markup).toBe("<p></p>");
    expect(result?.bindings).toEqual([]);
  });

  it("inserts one tbody for consecutive direct rows and preserves dynamic DOM paths", () => {
    const node = findElement(
      'function Page(props) { return <table><tr><td>{props.first}</td></tr><Fragment><tr><td>{props.second}</td></tr></Fragment><tbody><tr><td>{props.third}</td></tr></tbody></table>; }',
      "table",
    );
    const isFragment = (candidate: Node): boolean =>
      isJSXElement(candidate) &&
      isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "Fragment";
    const ir = buildTemplateIR(node, isFragment);
    if (!ir) throw new Error("Expected table IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result?.markup).toBe(
      "<table><tbody><tr><td><!--$v0--></td></tr><tr><td><!--$v1--></td></tr></tbody><tbody><tr><td><!--$v2--></td></tr></tbody></table>",
    );
    expect(result?.bindings.map((binding) => binding.targetPath)).toEqual([
      [0, 0, 0, 0],
      [0, 1, 0, 0],
      [1, 0, 0, 0],
    ]);
  });

  it("serializes textarea RCDATA when only its attributes are dynamic", () => {
    const node = findElement(
      "function Page(props) { return <textarea value={props.value}>Initial content</textarea>; }",
      "textarea",
    );
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected textarea IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result?.markup).toBe("<textarea>Initial content</textarea>");
    expect(result?.bindings.map((binding) => binding.targetPath)).toEqual([[]]);
  });

  it("serializes select, optgroup, and option attributes with parser-correct DOM paths", () => {
    const node = findElement(
      "function Page(props) { return <select value={props.value}><optgroup label={props.group}><option value={props.first}>First</option><option>Second</option></optgroup></select>; }",
      "select",
    );
    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected select IR");

    const result = serializeDynamicTemplateIR(ir, {
      isHoistableHeadElement: () => false,
      assertDocumentStructure: () => {},
    });

    expect(result?.markup).toBe(
      "<select><optgroup><option>First</option><option>Second</option></optgroup></select>",
    );
    expect(result?.bindings.map((binding) => binding.targetPath)).toEqual([
      [],
      [0],
      [0, 0],
    ]);
  });

  it("keeps dynamic RAWTEXT children on the host-element path", () => {
    const cases = [
      ["script", "function Page(props) { return <script>{props.code}</script>; }"],
      ["style", "function Page(props) { return <style>{props.rules}</style>; }"],
    ] as const;

    for (const [tag, source] of cases) {
      const node = findElement(source, tag);
      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected " + tag + " IR");
      expect(serializeDynamicTemplateIR(ir, {
        isHoistableHeadElement: () => false,
        assertDocumentStructure: () => {},
      })).toBeNull();
    }
  });

  it("keeps unsupported select, RCDATA, and dynamic RAWTEXT children on the host-element path", () => {
    const cases = [
      ["select", "function Page() { return <select><div>invalid</div></select>; }"],
      ["select", "function Page() { return <select>not an option</select>; }"],
      ["select", "function Page(props) { return <select>{props.options}</select>; }"],
      ["select", "function Page() { return <select><option><span>invalid</span></option></select>; }"],
      ["textarea", "function Page(props) { return <textarea>{props.value}</textarea>; }"],
      ["textarea", "function Page() { return <textarea><strong>invalid</strong></textarea>; }"],
      ["script", "function Page(props) { return <script>{props.code}</script>; }"],
      ["style", "function Page(props) { return <style>{props.rules}</style>; }"],
    ] as const;

    for (const [tag, source] of cases) {
      const node = findElement(source, tag);
      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected " + tag + " IR");
      expect(
        serializeDynamicTemplateIR(ir, {
          isHoistableHeadElement: () => false,
          assertDocumentStructure: () => {},
        }),
      ).toBeNull();
    }
  });

  it("rejects invalid table insertion contexts for host-element fallback", () => {
    const invalidSources = [
      "function Page() { return <table><div>invalid</div></table>; }",
      "function Page() { return <table><tbody><div>invalid</div></tbody></table>; }",
      "function Page(props) { return <table><tbody><tr>{props.value}</tr></tbody></table>; }",
      "function Page() { return <table>not a row</table>; }",
    ];

    for (const source of invalidSources) {
      const node = findElement(source, "table");
      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected table IR");
      expect(
        serializeDynamicTemplateIR(ir, {
          isHoistableHeadElement: () => false,
          assertDocumentStructure: () => {},
        }),
      ).toBeNull();
    }
  });

});
