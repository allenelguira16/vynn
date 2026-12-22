import { describe, expect, it } from "vitest";
import { compileJSXToIR } from "../src/lower";
import { generateSSRModule } from "../src/codegen-ssr";
import { parseVynnSource } from "../src/parse";

describe("SSR code generation", () => {
  it("emits dynamic attributes, spread props, and child values as chunks", () => {
    const program = compileJSXToIR(
      'export function App(props) { return <a href={props.href} {...props.attrs} onClick={props.handle}>Hello {props.name}</a> }'
    );
    const generated = generateSSRModule(program);

    expect(generated).toContain('import * as $ from "@vynn-next/server";');
    expect(generated).toContain("async function* renderSSR(props)");
    expect(generated).toContain('serializeAttributeValue("href"');
    expect(generated).toContain("serializeSpreadAttributes(props.attrs)");
    expect(generated).toContain("renderValueToAsyncChunks(props.name)");
    expect(() => parseVynnSource(generated, "generated-ssr.tsx")).not.toThrow();
  });

  it("creates an SSR Portal target for identifier refs in templates", () => {
    const program = compileJSXToIR(
      "let portalTarget; export function App() { return <aside ref={portalTarget} /> }"
    );
    const template = program.templates.find(value => value.ssrMarkup.includes("<aside"));
    expect(template?.ssrMarkup).toContain('data-vynn-bind-ref-0=""');

    const generated = generateSSRModule(program);
    expect(generated).toContain("createSSRPortalTarget()");
    expect(generated).toContain("portalTarget=");
    expect(generated).toContain('serializeAttributeValue("data-vynn-portal-target"');
    expect(generated).not.toContain("data-vynn-bind-ref-0");
    expect(() => parseVynnSource(generated, "identifier-ref-ssr.tsx")).not.toThrow();
  });

  it("emits conditional and keyed list blocks without server node objects", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <main>{props.visible ? <p>shown</p> : <p>hidden</p>}{props.items.map((item, index) => <li key={item.id}>{item.name}</li>)}</main> }"
    );
    const generated = generateSSRModule(program);

    expect(generated).toContain("if(props.visible)");
    expect(generated).toContain("for(const $_item");
    expect(generated).toContain("$_getItem");
    expect(generated).toContain("renderValueToAsyncChunks");
    expect(generated).not.toContain("ssrElement(");
    expect(() => parseVynnSource(generated, "generated-ssr.tsx")).not.toThrow();
  });

  it("handles nested templates without sharing marker scan state", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <section>{props.show ? <article>{props.title}</article> : <aside>{props.fallback}</aside>}<footer>{props.footer}</footer></section> }"
    );
    const generated = generateSSRModule(program);
    expect(generated).toContain("props.title");
    expect(generated).toContain("props.fallback");
    expect(generated).toContain("props.footer");
    expect(() => parseVynnSource(generated, "generated-ssr.tsx")).not.toThrow();
  });

  it("keeps child anchors in emitted SSR markup for hydration", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <section><p>{props.value}</p></section> }"
    );
    const generated = generateSSRModule(program);
    expect(generated).toContain('yield "<!--vynn:0-->";');
    expect(generated).toContain('yield "<!--/vynn:0-->";');
    expect(generated).toContain("renderValueToAsyncChunks(props.value)");
    expect(() => parseVynnSource(generated, "generated-ssr.tsx")).not.toThrow();
  });

  it("uses valid HTML placeholder attributes in the SSR template plan", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <a title={props.title} {...props.attrs}>open</a> }"
    );
    const template = program.templates.find(value => value.ssrMarkup.includes("<a"));
    expect(template?.ssrMarkup).toContain('data-vynn-bind-attr-0=""');
    expect(template?.ssrMarkup).toContain('data-vynn-bind-spread-1=""');

    const markup = template?.ssrMarkup ?? "";
    const openingTagEnd = markup.indexOf(">");
    expect(openingTagEnd).toBeGreaterThan(0);
    const openingTag = markup.slice(0, openingTagEnd + 1);
    expect(openingTag).toContain('data-vynn-bind-attr-0=""');
    expect(openingTag).toContain('data-vynn-bind-spread-1=""');
    expect(openingTag).not.toContain("<!--");
  });


  it("emits render-prop children for server Await components", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <Await value={props.promise} fallback={<p>wait</p>}>{({ result }) => <strong>{result}</strong>}</Await> }"
    );
    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;
    const component = program.root.bindings.find(binding => binding.kind === "component");
    expect(component?.kind).toBe("component");
    if (component?.kind !== "component") return;
    expect(component.node.renderProp?.parameters).toEqual(["{ result }"]);

    const generated = generateSSRModule(program);
    expect(generated).toContain("children:({ result }) => (async function*(){");
    expect(generated).toContain("renderValueToAsyncChunks(result)");
    expect(() => parseVynnSource(generated, "render-prop-ssr.tsx")).not.toThrow();
  });

  it("keeps cached ordinary children re-iterable for async-boundary resolution", () => {
    const program = compileJSXToIR(
      'import { Await } from "@vynn-next/render"; export function App() { return <Await fallback="wait"><p>ready</p></Await> }'
    );
    const generated = generateSSRModule(program);

    expect(generated).toContain(
      "[Symbol.asyncIterator]:()=> (async function*(){"
    );
    expect(() => parseVynnSource(generated, "repeatable-await-children.tsx")).not.toThrow();
  });

});
