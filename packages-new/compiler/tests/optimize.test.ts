import { describe, expect, it } from "vitest";
import { createRenderProgram } from "../src/ir";
import { optimizeRenderProgram } from "../src/optimize";
import { parseVynnSource } from "../src/parse";
import { compileJSXToIR } from "../src/lower";

describe("Render IR", () => {
  it("extracts a mixed DOM island with stable content-slot paths", () => {
    const root = {
      kind: "fragment" as const,
      children: [
        {
          kind: "element" as const,
          tag: "strong",
          attributes: [{ kind: "static" as const, name: "class", value: "label" }],
          children: [{ kind: "text" as const, value: "Name" }]
        },
        {
          kind: "dynamic-text" as const,
          expression: { code: "props.separator" }
        },
        {
          kind: "element" as const,
          tag: "strong",
          attributes: [{ kind: "static" as const, name: "class", value: "label" }],
          children: [{ kind: "text" as const, value: "Name" }]
        }
      ]
    };

    const optimized = optimizeRenderProgram(createRenderProgram(root));
    expect(optimized.templates).toHaveLength(1);
    expect(optimized.root.kind).toBe("template");

    if (optimized.root.kind === "template") {
      expect(optimized.root.bindings).toEqual([
        {
          kind: "content",
          path: [1],
          expression: { code: "props.separator" }
        }
      ]);
      expect(optimized.templates[0]?.markup).toContain("<!--vynn:0-->");
      expect(optimized.templates[0]?.markup.match(/<strong/g)).toHaveLength(2);
    }
  });

  it("extracts a mixed element rather than leaving the entire tree procedural", () => {
    const root = {
      kind: "element" as const,
      tag: "p",
      attributes: [],
      children: [
        { kind: "text" as const, value: "Hello " },
        { kind: "dynamic-text" as const, expression: { code: "props.name" } }
      ]
    };

    const optimized = optimizeRenderProgram(createRenderProgram(root));
    expect(optimized.templates).toHaveLength(1);
    expect(optimized.root.kind).toBe("template");

    if (optimized.root.kind === "template") {
      expect(optimized.root.bindings[0]?.kind).toBe("content");
      expect(optimized.templates[0]?.markup).toContain("<p>Hello <!--vynn:0--></p>");
    }
  });

  it("parses TSX through Oxc without coupling parsing to lowering", () => {
    const parsed = parseVynnSource("export function App() { return <main>hi</main> }");
    expect(parsed.filename).toBe("module.tsx");
    expect(parsed.ast).toBeTruthy();
  });

  it("lowers components, dynamic text, conditionals, and keyed maps into planned slots", () => {
    const program = compileJSXToIR(
      'export function App() { return <section className="page"><h1>Hello {user.name}</h1>{show ? <User /> : <p>none</p>}{items.map((item, index) => <li key={item.id}>{item.name}</li>)}</section> }'
    );

    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;

    const rootTemplate = program.templates.find(template =>
      template.markup.includes('<section class="page">')
    );
    expect(rootTemplate?.markup).toContain('<section class="page">');
    expect(program.root.bindings.map(binding => binding.kind)).toEqual([
      "content",
      "conditional",
      "each"
    ]);

    const conditional = program.root.bindings[1];
    expect(conditional?.kind).toBe("conditional");
    if (conditional?.kind === "conditional") {
      expect(conditional.node.consequent.kind).toBe("component");
      expect(conditional.node.alternate?.kind).toBe("template");
    }

    const each = program.root.bindings[2];
    expect(each?.kind).toBe("each");
    if (each?.kind === "each") {
      expect(each.node.itemName).toBe("item");
      expect(each.node.indexName).toBe("index");
      expect(each.node.key?.code).toBe("item.id");
      expect(each.node.trackItem).toBe(true);
      expect(each.node.trackIndex).toBe(true);
      expect(each.node.body.kind).toBe("template");
    }
  });

  it("plans dynamic attributes, events, refs, and spreads against one element path", () => {
    const program = compileJSXToIR(
      "export function App() { return <button title={props.title} onClick={props.handle} ref={props.buttonRef} {...props.attrs}>Save</button> }"
    );

    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;

    expect(program.root.bindings.map(binding => binding.kind)).toEqual([
      "attribute",
      "event",
      "ref",
      "spread"
    ]);

    for (const binding of program.root.bindings) {
      if (
        binding.kind === "attribute" ||
        binding.kind === "event" ||
        binding.kind === "ref" ||
        binding.kind === "spread"
      ) {
        expect(binding.elementPath).toEqual([0]);
      }
    }

    expect(program.templates[0]?.markup).toContain("<button>Save</button>");
  });

  it("plans dynamic RCDATA content as one parser-safe element binding", () => {
    const program = compileJSXToIR(
      'export function App() { return <title>Title: {props.title}</title> }'
    );
    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;

    expect(program.root.bindings).toEqual([
      {
        kind: "raw-content",
        elementPath: [0],
        parts: [
          { kind: "static", value: "Title: " },
          { kind: "dynamic", expression: { code: "props.title" } }
        ],
        mode: "rcdata",
        ssrIndex: 0
      }
    ]);
    expect(program.templates[0]?.markup).toContain(
      '<title data-vynn-bind-raw-0="">Title: </title>'
    );
    expect(program.templates[0]?.ssrMarkup).toContain(
      '<title data-vynn-bind-raw-0=""></title>'
    );
  });

  it("keeps unsupported parser contexts on the structural fallback", () => {
    const program = compileJSXToIR(
      "export function App() { return <plaintext>{props.value}</plaintext> }"
    );
    expect(program.root.kind).toBe("element");
  });


  it("keeps a separate server markup plan for dynamic attributes and spreads", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <a href={props.href} {...props.attrs}>open</a> }"
    );
    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;

    const template = program.templates.find(value => value.markup.includes("<a>"));
    expect(template?.ssrMarkup).toContain("<a");
    expect(template?.ssrMarkup).toContain('data-vynn-bind-attr-0=""');
    expect(template?.ssrMarkup).toContain('data-vynn-bind-spread-1=""');
    expect(program.root.bindings.filter(binding =>
      binding.kind === "attribute" || binding.kind === "spread"
    )).toHaveLength(2);
  });
});
