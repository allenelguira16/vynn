import { describe, expect, it } from "vitest";

import { forEachChild, isJSXElement, isJSXFragment, isType, type Node } from "../../src/ast.ts";
import { parseVynnModule } from "../../src/compiler/parse.ts";
import { buildTemplateIR } from "../../src/compiler/template-builder.ts";
import { serializeStaticTemplateIR } from "../../src/compiler/template-serialize.ts";

function findJSX(node: Node, predicate: (candidate: Node) => boolean): Node | undefined {
  if ((isJSXElement(node) || isJSXFragment(node)) && predicate(node)) return node;
  let result: Node | undefined;
  forEachChild(node, (child) => {
    if (!result) result = findJSX(child, predicate);
  });
  return result;
}

describe("template IR builder", () => {
  it("builds and serializes static intrinsic templates from IR", () => {
    const parsed = parseVynnModule(
      'function Page() { return <main className="page"><h1>Hello </h1><p>world</p></main>; }',
      "static.tsx",
    );
    const node = findJSX(parsed.program, (candidate) =>
      isJSXElement(candidate) && isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "main"
    );
    if (!node) throw new Error("Expected JSX main root");

    const ir = buildTemplateIR(node);
    expect(ir?.static).toBe(true);
    expect(serializeStaticTemplateIR(ir!)).toBe(
      '<main class="page"><h1>Hello </h1><p>world</p></main>',
    );
  });

  it("preserves empty text slots while serializing rootless fragments", () => {
    const parsed = parseVynnModule(
      'function Page() { return <>Name: {""} Hi</>; }',
      "fragment.tsx",
    );
    const node = findJSX(parsed.program, isJSXFragment);
    if (!node) throw new Error("Expected JSX fragment root");

    const ir = buildTemplateIR(node);
    expect(ir?.root.kind).toBe("fragment");
    expect(serializeStaticTemplateIR(ir!)).toBe("Name: <!--$0--> Hi");
  });

  it("stores a Fragment key on the fragment range instead of its children", () => {
    const parsed = parseVynnModule(
      'function Page(item) { return <Fragment key={item.id}><dt>{item.name}</dt><dd>{item.description}</dd></Fragment>; }',
      "keyed-fragment.tsx",
    );
    const node = findJSX(parsed.program, (candidate) =>
      isJSXElement(candidate) && isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "Fragment"
    );
    if (!node) throw new Error("Expected keyed Fragment root");

    const ir = buildTemplateIR(node);
    expect(ir?.root.kind).toBe("fragment");
    if (ir?.root.kind !== "fragment") throw new Error("Expected fragment IR");
    expect(ir.root.key).toBeDefined();
    expect(ir.root.children).toHaveLength(2);
    expect(ir.bindings.map((binding) => binding.kind)).toEqual(["child", "child"]);
  });
  it("inherits SVG namespaces for fragment roots inside SVG parents", () => {
    const parsed = parseVynnModule(
      'function Icon() { return <svg><Fragment><use viewBox="0 0 10 10" /></Fragment></svg>; }',
      "svg-fragment.tsx",
    );
    const fragment = findJSX(parsed.program, (candidate) =>
      isJSXElement(candidate) && isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "Fragment"
    );
    if (!fragment) throw new Error("Expected Fragment inside SVG");

    const svgElements = new WeakSet<object>();
    const visit = (node: Node, insideSvg = false): void => {
      if (isJSXElement(node)) {
        const tag = isType(node.openingElement.name, "JSXIdentifier")
          ? node.openingElement.name.name.toLowerCase()
          : "";
        const nextInsideSvg = insideSvg || tag === "svg";
        if (nextInsideSvg) svgElements.add(node);
        forEachChild(node, (child) => visit(child, nextInsideSvg && tag !== "foreignobject"));
        return;
      }
      forEachChild(node, (child) => visit(child, insideSvg));
    };
    visit(parsed.program);

    const ir = buildTemplateIR(
      fragment,
      (candidate) => isJSXElement(candidate) &&
        isType(candidate.openingElement.name, "JSXIdentifier") &&
        candidate.openingElement.name.name === "Fragment",
      (candidate) => svgElements.has(candidate) ? "svg" : undefined,
    );

    expect(ir?.root.kind).toBe("fragment");
    expect(serializeStaticTemplateIR(ir!)).toBe('<use viewBox="0 0 10 10"></use>');
  });


  it("serializes static textarea RCDATA and select insertion contexts", () => {
    const sources = [
      [
        'function Page() { return <textarea>Plain text</textarea>; }',
        "<textarea>Plain text</textarea>",
      ],
      [
        'function Page() { return <select><option value="a">Alpha</option><optgroup label="B"><option>Beta</option></optgroup></select>; }',
        '<select><option value="a">Alpha</option><optgroup label="B"><option>Beta</option></optgroup></select>',
      ],
    ] as const;

    for (const [source, expected] of sources) {
      const parsed = parseVynnModule(source, "static-parser-context.tsx");
      const tag = source.includes("<textarea") ? "textarea" : "select";
      const node = findJSX(parsed.program, (candidate) =>
        isJSXElement(candidate) &&
        isType(candidate.openingElement.name, "JSXIdentifier") &&
        candidate.openingElement.name.name === tag
      );
      if (!node) throw new Error("Expected JSX " + tag + " root");

      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected " + tag + " IR");
      expect(serializeStaticTemplateIR(ir)).toBe(expected);
    }
  });

  it("declines RAWTEXT elements for host-element construction", () => {
    const sources = [
      'function Page() { return <script>if (a &lt; b) value = "&amp;";</script>; }',
      'function Page() { return <style>.app &#123; content: "&amp;"; &#125;</style>; }',
      'function Page() { return <xmp>&lt;strong&gt;literal&lt;/strong&gt;</xmp>; }',
      'function Page() { return <noembed>fallback &amp; content</noembed>; }',
      'function Page() { return <noframes>fallback &amp; content</noframes>; }',
    ];

    for (const source of sources) {
      const parsed = parseVynnModule(source, "raw-text-fallback.tsx");
      const node = findJSX(parsed.program, isJSXElement);
      if (!node) throw new Error("Expected RAWTEXT JSX root");
      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected RAWTEXT IR");
      expect(serializeStaticTemplateIR(ir)).toBeNull();
    }
  });

  it("rejects static markup that cannot be represented in textarea or select parsing modes", () => {
    const sources = [
      'function Page() { return <textarea><strong>invalid</strong></textarea>; }',
      'function Page() { return <select><div>invalid</div></select>; }',
      'function Page() { return <option>not a select child</option>; }',
      'function Page() { return <textarea value="preset">Initial</textarea>; }',
      'function Page() { return <select value="a"><option value="a">A</option></select>; }',
    ];

    for (const source of sources) {
      const parsed = parseVynnModule(source, "static-parser-fallback.tsx");
      const node = findJSX(parsed.program, isJSXElement);
      if (!node) throw new Error("Expected JSX root");

      const ir = buildTemplateIR(node);
      if (!ir) throw new Error("Expected fallback IR");
      expect(serializeStaticTemplateIR(ir)).toBeNull();
    }
  });

  it("serializes static direct table rows with an implicit tbody", () => {
    const parsed = parseVynnModule(
      'function Page() { return <table><tr><td>One</td></tr><tr><td>Two</td></tr></table>; }',
      "static-table-rows.tsx",
    );
    const node = findJSX(parsed.program, (candidate) =>
      isJSXElement(candidate) &&
      isType(candidate.openingElement.name, "JSXIdentifier") &&
      candidate.openingElement.name.name === "table"
    );
    if (!node) throw new Error("Expected JSX table root");

    const ir = buildTemplateIR(node);
    if (!ir) throw new Error("Expected table IR");
    expect(ir.static).toBe(true);
    expect(serializeStaticTemplateIR(ir)).toBe(
      "<table><tbody><tr><td>One</td></tr><tr><td>Two</td></tr></tbody></table>",
    );
  });

});
