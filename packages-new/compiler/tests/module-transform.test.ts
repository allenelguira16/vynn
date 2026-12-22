import { describe, expect, it } from "vitest";
import { parseVynnSource } from "../src/parse";
import { transformVynnModule, transformVynnServerModule } from "../src/module-transform";

function countNodeType(root: unknown, expectedType: string): number {
  let count = 0;
  const visited = new WeakSet<object>();

  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }

    const node = value as Record<string, unknown>;
    if (node.type === expectedType) count++;

    for (const [key, child] of Object.entries(node)) {
      if (key === "parent" || key === "loc" || key === "range" || key === "comments" || key === "tokens") {
        continue;
      }
      visit(child);
    }
  };

  visit(root);
  return count;
}

describe("source module transform", () => {
  it("lowers JSX in multiple components while preserving imports and local scope", () => {
    const source = [
      'import { Child } from "./Child";',
      "",
      "export function App(props: { title: string; show: boolean }) {",
      "  const heading = props.title.toUpperCase();",
      "  if (!props.show) return null;",
      '  return <main class="app"><Child label={heading} /><h1>{heading}</h1></main>;',
      "}",
      "",
      "export const Badge = (props: { label: string }) => <button>{props.label}</button>;",
      ""
    ].join("\n");
    const transformed = transformVynnModule(source, "App.tsx");
    const parsed = parseVynnSource(transformed, "App.tsx");

    expect(transformed).toContain('import { Child } from "./Child";');
    expect(transformed).toContain('import * as $ from "@vynn-next/render";');
    expect(transformed).toContain("$_template0_t0");
    expect(transformed).toContain("$_template1_t0");
    expect(transformed).toContain("props.title.toUpperCase()");
    expect(transformed).toContain("Child");
    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
    expect(countNodeType(parsed.ast, "JSXFragment")).toBe(0);
  });

  it("chooses collision-free runtime and local helper identifiers", () => {
    const source = [
      "const $ = 10;",
      "export const View = (props: { value: string }) => <p>{props.value + $}</p>;",
      ""
    ].join("\n");
    const transformed = transformVynnModule(source, "View.tsx");
    const parsed = parseVynnSource(transformed, "View.tsx");

    expect(transformed).toContain('import * as $1 from "@vynn-next/render";');
    expect(transformed).toContain("$1_local0_");
    expect(transformed).toContain("$1_template0_t0");
    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
  });

  it("leaves modules without JSX byte-for-byte unchanged", () => {
    const source = "export function add(left: number, right: number) { return left + right; }\n";
    expect(transformVynnModule(source, "math.ts")).toBe(source);
  });


  it("transforms complete modules into composable SSR generators", () => {
    const source = [
      'import { Child } from "./Child";',
      "",
      "export function App(props: { name: string }) {",
      "  return <main><Child label={props.name} /><p>{props.name}</p></main>;",
      "}",
      "",
      "export const Badge = (props: { value: string }) => <button>{props.value}</button>;",
      ""
    ].join("\n");
    const transformed = transformVynnServerModule(source, "App.tsx");
    const parsed = parseVynnSource(transformed, "App.tsx");

    expect(transformed).toContain('import { Child } from "./Child";');
    expect(transformed).toContain('import * as $ from "@vynn-next/server";');
    expect(transformed).toContain("(async function*(){");
    expect(transformed).toContain("renderValueToAsyncChunks(Child(");
    expect(transformed).toContain("props.name");
    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
  });


  it("preserves component render-prop callbacks that return server render nodes", () => {
    const source = [
      'import { Await } from "./await";',
      'import { ssrElement } from "@vynn-next/server";',
      "export function App() {",
      "  return <Await value={Promise.resolve('done')} fallback='waiting'>",
      "    {({ result }) => ssrElement('strong', {}, result)}",
      "  </Await>;",
      "}",
      ""
    ].join("\n");
    const transformed = transformVynnServerModule(source, "Await.tsx");
    const parsed = parseVynnSource(transformed, "Await.tsx");

    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
    expect(transformed).toContain("children:({ result }) => (async function*(){");
    expect(transformed).toContain("renderValueToAsyncChunks(ssrElement('strong', {}, result))");
  });


  it("erases TypeScript annotations from generated SSR render-prop parameters", () => {
    const source = [
      'import { Await } from "./await";',
      'import { ssrElement } from "@vynn-next/server";',
      "export function App() {",
      "  return <Await value={Promise.resolve('done')} fallback='waiting'>",
      "    {({ result }: { result: string }) => ssrElement('strong', {}, result)}",
      "  </Await>;",
      "}",
      ""
    ].join("\n");
    const transformed = transformVynnServerModule(source, "TypedAwait.tsx");

    expect(transformed).toContain("children:({ result }) => (async function*(){");
    expect(transformed).not.toContain("result: string");
  });

  it("chooses collision-free SSR runtime and local names", () => {
    const source = [
      "const $ = 2;",
      "export const View = (props: { values: string[] }) => <ul>{props.values.map((item) => <li>{item + $}</li>)}</ul>;",
      ""
    ].join("\n");
    const transformed = transformVynnServerModule(source, "View.tsx");
    const parsed = parseVynnSource(transformed, "View.tsx");

    expect(transformed).toContain('import * as $1 from "@vynn-next/server";');
    expect(transformed).toContain("$1_ssr_local0_");
    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
  });
  it("transforms every sibling JSX subtree in object and call expressions", () => {
    const source = [
      'const views = { primary: <i>one</i>, secondary: <b>two</b> };',
      'const combined = wrap(<section>three</section>, views);',
      'export { views, combined };',
      ''
    ].join("\n");
    const transformed = transformVynnModule(source, "expressions.tsx");
    const parsed = parseVynnSource(transformed, "expressions.tsx");

    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
    expect(transformed).toContain("$_template0_t0");
    expect(transformed).toContain("$_template1_t0");
    expect(transformed).toContain("$_template2_t0");
    expect(transformed).toContain("wrap(");
    expect(transformed).toContain("const views = {");
  });

  it("transforms sibling JSX values throughout server module expressions", () => {
    const source = [
      'const views = { primary: <i>one</i>, secondary: <b>two</b> };',
      'export const combined = wrap(<section>three</section>, views);',
      ''
    ].join("\n");
    const transformed = transformVynnServerModule(source, "expressions.tsx");
    const parsed = parseVynnSource(transformed, "expressions.tsx");

    expect(countNodeType(parsed.ast, "JSXElement")).toBe(0);
    expect(transformed.match(/\(async function\*\(\)\{/g)).toHaveLength(3);
    expect(transformed).toContain("wrap(");
  });

});
