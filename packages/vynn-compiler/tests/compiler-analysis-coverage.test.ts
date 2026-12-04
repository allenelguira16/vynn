import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("compiler analysis coverage branches", () => {
  it("keeps a function-scoped var prop as a local binding", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        if (replace) {
          var title = "replacement";
        }
        return <p>{title}</p>;
      }`,
      "function-var-prop.tsx",
    );

    expect(code).toContain("var title = props.title");
    expect(code).toContain('var title = "replacement"');
    expect(code).toContain("<p>");
  });

  it("creates a block for an expression-bodied component with computed prop accessors", () => {
    const code = transformVynnOxc(
      `const Field = ({ [fieldName]: value = fallback }) => <p>{value}</p>;`,
      "expression-computed-prop.tsx",
    );

    expect(code).toContain("const Field = _$cmpnt");
    expect(code).toContain("const _propKey");
    expect(code).toContain("const _root = _tmpl()");
    expect(code).toContain("return _root");
    expect(code).toContain("getValue");
  });

  it("keeps a switch-case class declaration from shadowing the component prop", () => {
    const code = transformVynnOxc(
      `function Card({ title, mode }) {
        switch (mode) {
          case "local":
            class title {
              static label = "local";
            }
            console.log(title.label);
            break;
          default:
            console.log(title);
        }
        return <p>{title}</p>;
      }`,
      "switch-class-prop.tsx",
    );

    expect(code).toContain("switch (props.mode)");
    expect(code).toContain('class title');
    expect(code).toContain("console.log(title.label)");
    expect(code).toContain("console.log(title)");
    expect(code).toContain("props.title");
  });

  it("reports a keyed map callback without an item parameter", () => {
    expect(() =>
      transformVynnOxc(
        `function Page() {
          return <ul>{items.map(() => <li key="fixed">Empty</li>)}</ul>;
        }`,
        "keyed-map-missing-item.tsx",
      ),
    ).toThrow(
      /keyed-map-missing-item\.tsx:\d+:\d+: .*Keyed list callbacks support identifier and object-pattern item parameters/,
    );
  });

  it("walks a composite row key when it does not reference the map index", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <ul>{items.map((item, index) =>
          <li key={item.id}>{index}:{item.name}</li>
        )}</ul>;
      }`,
      "keyed-composite-key-with-index.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("return item.id;");
    expect(code).toContain("index.value");
  });

  it("rewrites outer prop references in nested parameter defaults and rest patterns", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const render = ({ label = title, ...attributes }) => attributes[label];
        return <p>{render({})}</p>;
      }`,
      "nested-default-rest-prop.tsx",
    );

    expect(code).toContain("props.title");
    expect(code).toContain("label = props.title");
    expect(code).toContain("...attributes");
  });
});
