import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX embedded expression transforms", () => {
  it("transforms JSX nested in constructor arguments", () => {
    const code = transformVynnOxc(
      "function Page() { return <main>{new Widget(<span>Constructed</span>)}</main>; }",
      "new-expression.tsx",
    );

    expect(code).toContain("new Widget(");
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("Constructed");
    expect(code).not.toContain("new Widget(<span>");
  });

  it("transforms JSX inside tagged-template substitutions", () => {
    const code = transformVynnOxc(
      "function Page() { return <main>{tag`prefix ${<span>Tagged</span>}`}</main>; }",
      "tagged-template.tsx",
    );

    expect(code).toContain("tag`prefix ${");
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("Tagged");
    expect(code).not.toContain("${<span>");
  });

  it("transforms JSX in class-expression field initializers", () => {
    const code = transformVynnOxc(
      "function Page() { const Holder = class { child = <span>Class field</span>; }; return <main />; }",
      "class-expression.tsx",
    );

    expect(code).toContain("class {");
    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("Class field");
    expect(code).not.toContain("child = <span>");
  });

  it("preserves template literals while transforming their expressions", () => {
    const code = transformVynnOxc(
      `function Greeting(props: { name: string }) {
        return <p>{\`Hello \${props.name}!\`}</p>;
      }`,
      "template-expression.tsx",
    );

    expect(code).toContain("Hello");
    expect(code).toContain("props.name");
    expect(code).toContain("_$insert");
  });

  it("transforms each expression in a sequence", () => {
    const code = transformVynnOxc(
      `function Page(props: { value: string }) {
        return <p>{(trackRender(), props.value)}</p>;
      }`,
      "sequence-expression.tsx",
    );

    expect(code).toContain("trackRender()");
    expect(code).toContain("props.value");
  });

  it("transforms unary expression arguments", () => {
    const code = transformVynnOxc(
      `function Toggle(props: { disabled: boolean }) {
        return <p>{!props.disabled}</p>;
      }`,
      "unary-expression.tsx",
    );

    expect(code).toContain("!props.disabled");
  });

  it("transforms await expressions in component locals", () => {
    const code = transformVynnOxc(
      `async function Page(props: { load: () => Promise<string> }) {
        const value = await props.load();
        return <p>{value}</p>;
      }`,
      "await-expression.tsx",
    );

    expect(code).toContain("await props.load()");
    expect(code).toContain("props.load");
    expect(code).toContain("_$insert");
  });

  it("transforms assignment expression values without rewriting the target", () => {
    const code = transformVynnOxc(
      `function Page(props: { value: string }) {
        let current;
        return <p>{(current = props.value)}</p>;
      }`,
      "assignment-expression.tsx",
    );

    expect(code).toContain("current = props.value");
    expect(code).toContain("props.value");
  });

  it("transforms both sides of binary expressions", () => {
    const code = transformVynnOxc(
      `function Page(props: { count: number; offset: number }) {
        return <p>{props.count + props.offset}</p>;
      }`,
      "binary-expression.tsx",
    );

    expect(code).toContain("props.count + props.offset");
  });

  it("transforms computed member access expressions", () => {
    const code = transformVynnOxc(
      `function Page(props: { values: string[]; index: number }) {
        return <p>{props.values[props.index]}</p>;
      }`,
      "computed-member.tsx",
    );

    expect(code).toContain("props.values[props.index]");
  });

  it("transforms spread arguments in ordinary calls", () => {
    const code = transformVynnOxc(
      `function Page(props: { values: string[] }) {
        return <p>{format(...props.values)}</p>;
      }`,
      "spread-call.tsx",
    );

    expect(code).toContain("format(...props.values)");
  });

  it("transforms object expressions with spread properties", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string; active: boolean }) {
        const options = { ...props, label: props.label };
        return <p>{options.label}</p>;
      }`,
      "object-spread.tsx",
    );

    expect(code).toContain("...props");
    expect(code).toContain("label: props.label");
  });

  it("transforms object methods without losing their function bodies", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string }) {
        const options = {
          get label() {
            return props.label;
          },
        };
        return <p>{options.label}</p>;
      }`,
      "object-method.tsx",
    );

    expect(code).toContain("get label()");
    expect(code).toContain("return props.label");
  });

  it("transforms function expressions inside JSX children", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <div>{function render() { return <span>Rendered</span>; }}</div>;
      }`,
      "function-expression.tsx",
    );

    expect(code).toContain("function render()");
    expect(code).toContain("Rendered");
    expect(code).toContain("_$staticTemplate");
  });

  it("keeps update expressions intact inside dynamic bindings", () => {
    const code = transformVynnOxc(
      `function Counter() {
        let count = 0;
        return <button onClick={() => count++}>{count}</button>;
      }`,
      "update-expression.tsx",
    );

    expect(code).toContain("count++");
    expect(code).toContain("_$on");
  });

  it("transforms TypeScript satisfies expressions", () => {
    const code = transformVynnOxc(
      `function Page(props: { value: string }) {
        return <p>{props.value satisfies string}</p>;
      }`,
      "satisfies-expression.tsx",
    );

    expect(code).toContain("props.value");
    expect(code).toContain("satisfies string");
  });

  it("transforms conditional expressions that do not contain JSX branches", () => {
    const code = transformVynnOxc(
      `function Page(props: { ready: boolean; first: string; second: string }) {
        return <p>{props.ready ? props.first : props.second}</p>;
      }`,
      "plain-conditional.tsx",
    );

    expect(code).toContain("props.ready ? props.first : props.second");
    expect(code).not.toContain("_$if");
  });

  it("recognizes computed map member calls that return JSX", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items["map"]((item) => <li>{item.name}</li>)}</>;
      }`,
      "computed-map.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("item.value.name");
  });

  it("does not lower map calls whose callback argument is spread", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items.map(...callbacks)}</>;
      }`,
      "spread-map.tsx",
    );

    expect(code).not.toContain("_$for(");
    expect(code).toContain("items.map");
    expect(code).toContain("...callbacks");
  });

  it("does not lower map callbacks that do not return JSX", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items.map((item) => item.name)}</>;
      }`,
      "plain-map.tsx",
    );

    expect(code).not.toContain("_$for(");
    expect(code).toContain("items.map");
    expect(code).toContain("item.name");
  });


  it("does not treat a map call without a callback as a render list", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{users.map()}</ul>;
      }`,
      "map-without-callback.tsx",
    );

    expect(code).toContain("users.map()");
    expect(code).not.toContain("_$for");
  });

  it("keeps JSX callbacks on non-map array methods", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{users.filter((user) => <li>{user.name}</li>)}</ul>;
      }`,
      "filter-with-jsx-callback.tsx",
    );

    expect(code).toContain("users.filter");
    expect(code).not.toContain("_$for");
  });

  it("does not infer a list from a computed method name", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{users[method]((user) => <li>{user.name}</li>)}</ul>;
      }`,
      "computed-dynamic-method.tsx",
    );

    expect(code).toContain("users[method]");
    expect(code).not.toContain("_$for");
  });

  it("keeps computed non-map methods as ordinary calls", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{users["filter"]((user) => <li>{user.name}</li>)}</ul>;
      }`,
      "computed-filter-method.tsx",
    );

    expect(code).toContain("filter");
    expect(code).not.toContain("_$for");
  });

  it("does not treat a spread callback argument as a render list", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{users.map(...callbacks)}</ul>;
      }`,
      "map-spread-callback.tsx",
    );

    expect(code).toContain("users.map");
    expect(code).not.toContain("_$for");
  });

  it("wraps arrays of JSX elements in a list identity helper", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <section>{[<span>One</span>, <span>Two</span>]}</section>;
      }`,
      "jsx-array-identity.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("One");
    expect(code).toContain("Two");
  });

  it("transforms JSX inside a named ordinary default export", () => {
    const code = transformVynnOxc(
      `export default function renderPage(props: { title: string }) {
        const createView = () => <main>{props.title}</main>;
        return createView();
      }`,
      "default-render-export.tsx",
    );

    expect(code).toContain("function renderPage");
    expect(code).toContain("createView");
    expect(code).toContain("props.title");
    expect(code).toContain("_$template");
  });

  it("transforms JSX returned from a switch case", () => {
    const code = transformVynnOxc(
      `function Page(props: { mode: string }) {
        switch (props.mode) {
          case "ready":
            return <main>Ready</main>;
          default:
            return <main>Pending</main>;
        }
      }`,
      "switch-return.tsx",
    );

    expect(code).toContain("switch (props.mode)");
    expect(code).toContain("Ready");
    expect(code).toContain("Pending");
    expect(code).toContain("_$staticTemplate");
  });

  it("transforms JSX returned from a loop body", () => {
    const code = transformVynnOxc(
      `function Page() {
        while (hasMore()) {
          if (isReady()) return <main>Ready</main>;
          break;
        }
        return <main>Done</main>;
      }`,
      "loop-return.tsx",
    );

    expect(code).toContain("while (hasMore())");
    expect(code).toContain("Ready");
    expect(code).toContain("Done");
    expect(code).toContain("_$staticTemplate");
  });

  it("transforms JSX in exported nested declarations", () => {
    const code = transformVynnOxc(
      `export function createRenderer() {
        function render() {
          return <main>Nested export</main>;
        }
        return render;
      }`,
      "nested-export.tsx",
    );

    expect(code).toContain("function createRenderer");
    expect(code).toContain("function render");
    expect(code).toContain("Nested export");
    expect(code).toContain("_$staticTemplate");
  });
});
