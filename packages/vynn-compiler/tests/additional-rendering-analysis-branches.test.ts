import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("additional compiler rendering and analysis branches", () => {
  it("flattens nested fragments returned from component statements", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>
          <><span>First</span></>
          <><strong>Second</strong>{ "third" }</>
        </>;
      }`,
      "nested-statement-fragments.tsx",
    );

    expect(code).toContain("First");
    expect(code).toContain("Second");
    expect(code).toContain("third");
    expect(code).toContain("_$staticTemplate");
  });

  it("compiles nested fragments and literal text inside dynamic expression callbacks", () => {
    const code = transformVynnOxc(
      `function Page(props: { value: string }) {
        return <main>{() => <><><span>Nested</span></><>{props.value}{ "!" }</></>}</main>;
      }`,
      "nested-expression-fragments.tsx",
    );

    expect(code).toContain("Nested");
    expect(code).toContain("props.value");
    expect(code).toContain("_$nodes");
  });

  it("collects nested title fragments, literal values, and dynamic child markers", () => {
    const code = transformVynnOxc(
      `function Document(props: { title: string }) {
        return <html>
          <head><title><>Welcome {props.title}{42}<><span> today</span></></></title></head>
          <body><main>Home</main></body>
        </html>;
      }`,
      "nested-dynamic-title.tsx",
    );

    expect(code).toContain("_$insert");
    expect(code).toContain("props.title");
    expect(code).toContain("Welcome ");
    expect(code).toContain(" today");
    expect(code).toContain("42");
  });

  it("collects fragments, expressions, components, and spread props in head groups", () => {
    const code = transformVynnOxc(
      `function ExtraMeta() {
        return <meta name="theme-color" content="dark" />;
      }
      function Document(props: { description: string; attributes: Record<string, unknown> }) {
        return <>
          <head>
            <>
              <title>Vynn</title>
              {props.description}
              <ExtraMeta />
            </>
            <meta {...props.attributes} />
          </head>
          <main>Home</main>
        </>;
      }`,
      "head-group-composite-children.tsx",
    );

    expect(code).toContain("_$registerHeadGroup");
    expect(code).toContain("_$registerHead");
    expect(code).toContain("ExtraMeta(");
    expect(code).toContain("props.description");
    expect(code).toContain("...props.attributes");
  });

  it("keeps computed prop references inside nested object methods and destructuring defaults", () => {
    const code = transformVynnOxc(
      `function Card({ title, field, fallback }) {
        const render = ({ [field]: value = fallback, ...rest }) => ({
          [title]: value,
          get label() { return title; },
          ...rest,
        });
        return <p>{render(record).label}</p>;
      }`,
      "nested-computed-object-prop-references.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain("props.field");
    expect(code).toContain("props.fallback");
    expect(code).toContain("get label()");
  });

  it("rejects unsupported keyed list item patterns", () => {
    expect(() =>
      transformVynnOxc(
        `function List() {
          return <>{items.map(([id]) => <li key={id} />)}</>;
        }`,
        "unsupported-keyed-array-pattern.tsx",
      ),
    ).toThrow("Keyed list callbacks support identifier and object-pattern item parameters");
  });

  it("retains object method bodies while transforming embedded expressions", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string }) {
        const renderers = {
          render() {
            return <span>{props.label}</span>;
          },
        };
        return <main>{renderers.render()}</main>;
      }`,
      "object-method-expression.tsx",
    );

    expect(code).toContain("render()");
    expect(code).toContain("props.label");
    expect(code).toContain("_$template");
  });
  it("returns ordinary modules unchanged when no JSX is present", () => {
    const source = "export const answer: number = 42;";
    expect(transformVynnOxc(source, "plain-module.ts")).toBe(source);
  });

  it("keeps array-destructured component parameters native", () => {
    const code = transformVynnOxc(
      `function Tuple([first, second]: [string, string]) {
        return <p>{first}:{second}</p>;
      }`,
      "array-component-props.tsx",
    );

    expect(code).toMatch(/\[\s*first,\s*second\s*\]/);
    expect(code).toContain("first");
    expect(code).toContain("second");
  });

  it("recognizes computed map calls while retaining async JSX callbacks", () => {
    const code = transformVynnOxc(
      `function List(props: { items: string[] }) {
        return <ul>
          {props.items["map"]((item) => <li>{item}</li>)}
          {props.items.map(async (item) => <li>{item}</li>)}
        </ul>;
      }`,
      "computed-and-async-map.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("async");
    expect(code).toContain("props.items");
  });

  it("resolves callback aliases exported separately from their declarations", () => {
    const code = transformVynnOxc(
      `const Row = (item: { name: string }) => <li>{item.name}</li>;
      export { Row as ItemRow };
      export default function List(props: { items: { name: string }[] }) {
        return <ul>{props.items.map(Row)}</ul>;
      }`,
      "exported-render-callback.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("Row");
    expect(code).toContain("export { Row as ItemRow }");
  });

  it("rejects keyed map callbacks without an item parameter", () => {
    expect(() =>
      transformVynnOxc(
        `function List() {
          return <>{items.map(() => <li key="fixed" />)}</>;
        }`,
        "keyed-list-without-item.tsx",
      ),
    ).toThrow("Keyed list callbacks support identifier and object-pattern item parameters.");
  });

  it("rejects a keyed row whose key attribute has no value", () => {
    expect(() =>
      transformVynnOxc(
        `function List() {
          return <>{items.map((item) => <li key />)}</>;
        }`,
        "keyed-list-empty-attribute.tsx",
      ),
    ).toThrow("A list row key must be a string literal or a JSX expression");
  });

  it("preserves a defaulted index parameter when the key references it", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items.map((item, index = 0) => <li key={index}>{item.name}</li>)}</>;
      }`,
      "keyed-list-default-index.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("index = 0");
    expect(code).toContain("return index");
  });

  it("finds the index when it is nested inside a key expression", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items.map((item, index) => <li key={String(index)}>{item.name}</li>)}</>;
      }`,
      "keyed-list-nested-index-expression.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("String(index)");
  });

  it("shadows item and index names in nested keyed list callbacks", () => {
    const code = transformVynnOxc(
      `function List() {
        return <>{items.map((item, index) =>
          <ul key={index}>
            {item.children.map((item, index) => <li key={index}>{item.name}</li>)}
          </ul>
        )}</>;
      }`,
      "nested-keyed-list-shadowing.tsx",
    );

    expect(code.match(/_\$for\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(code).toContain("item.value");
    expect(code).toContain("index");
  });

});
