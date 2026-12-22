import { describe, expect, it } from "vitest";
import { compileJSXToIR } from "../src/lower";
import { generateDOMModule } from "../src/codegen-dom";
import { parseVynnSource } from "../src/parse";

describe("DOM code generation", () => {
  it("emits module-hoisted templates and grouped dynamic bindings", () => {
    const program = compileJSXToIR(
      'export function App(props) { return <button title={props.title} onClick={props.onClick}>Open {props.name}</button> }'
    );
    const generated = generateDOMModule(program, { parameters: ["props"] });

    expect(generated).toContain('from "@vynn-next/render"');
    expect(generated).toContain("$.template(");
    expect(generated).toContain("$.nodeAt(");
    expect(generated).toContain("$.createContentSlotFromAnchor(");
    expect(generated).toContain("$.templateEffect(");
    expect(generated).toContain("$.createEventBinding(");
    expect(() => parseVynnSource(generated, "generated.tsx")).not.toThrow();
  });

  it("assigns identifier refs before component blocks consume them", () => {
    const program = compileJSXToIR(
      "let target; export function App() { return <><aside ref={target}></aside><Portal mount={target} /></>; }"
    );
    const generated = generateDOMModule(program);
    const refBinding = generated.indexOf("target=");
    const componentCall = generated.indexOf("componentBlockFromAnchor");

    expect(refBinding).toBeGreaterThanOrEqual(0);
    expect(componentCall).toBeGreaterThan(refBinding);
  });

  it("assigns identifier refs while preserving callback refs", () => {
    const program = compileJSXToIR(
      "let portalTarget; export function App() { return <aside ref={portalTarget} /> }"
    );
    const generated = generateDOMModule(program);

    expect(generated).toContain('typeof portalTarget === "function"');
    expect(generated).toContain("portalTarget=");
    expect(() => parseVynnSource(generated, "identifier-ref.tsx")).not.toThrow();
  });

  it("rewrites keyed row item and index expressions to reactive getters", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <ul>{props.items.map((item, index) => <li key={item.id} data-index={index}>{item.name}</li>)}</ul> }"
    );
    const generated = generateDOMModule(program, { parameters: ["props"] });

    expect(generated).toContain("$.eachBlockFromAnchor(");
    expect(generated).toMatch(/\$_getItem\d+\(\)\.name/);
    expect(generated).toMatch(/\$_getIndex\d+\(\)/);
    expect(generated).toContain("keyItem");
    expect(() => parseVynnSource(generated, "generated.tsx")).not.toThrow();
  });

  it("preserves shorthand object keys when rewriting a row identifier", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <ul>{props.items.map((item) => <li data={({ item })}>{item.name}</li>)}</ul> }"
    );
    const generated = generateDOMModule(program, { parameters: ["props"] });
    expect(generated).toMatch(/item:\s*\$_getItem\d+\(\)/);
  });


  it("preserves render-prop children as a callback", () => {
    const program = compileJSXToIR(
      "export function App(props) { return <Await value={props.promise} fallback={<p>wait</p>}>{({ result }) => <strong>{result}</strong>}</Await> }"
    );
    expect(program.root.kind).toBe("template");
    if (program.root.kind !== "template") return;
    const component = program.root.bindings.find(binding => binding.kind === "component");
    expect(component?.kind).toBe("component");
    if (component?.kind !== "component") return;
    expect(component.node.renderProp?.parameters).toEqual(["{ result }"]);
    expect(component.node.renderProp?.body.kind).toBe("template");

    const generated = generateDOMModule(program, { parameters: ["props"] });
    expect(generated).toContain("children:({ result })=>");
    expect(generated).toContain("result");
    expect(() => parseVynnSource(generated, "render-prop.tsx")).not.toThrow();
  });

  it("emits one child expression in a reusable cached getter", () => {
    const program = compileJSXToIR(
      'export function App(props) { return <Await fallback="Loading..."><span>{props.value}</span></Await> }'
    );
    const generated = generateDOMModule(program, { parameters: ["props"] });

    expect(generated).toContain("shouldRecreateChildren(");
    expect(generated).toContain("fragmentFromValues([");
    expect(generated).toContain("get children()");
    expect(generated).not.toContain("__vynnRenderChildren");
    expect(generated.match(/props\.value/g)).toHaveLength(1);
    expect(() => parseVynnSource(generated, "await-children.tsx")).not.toThrow();
  });
});
