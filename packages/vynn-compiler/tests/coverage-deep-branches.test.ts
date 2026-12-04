import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("compiler deep branch coverage", () => {
  it("rewrites prop references in nested array parameter defaults and preserves holes", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const render = ([first = title, , last = title]) => first + last;
        return <p>{render(values)}{title}</p>;
      }`,
      "nested-array-parameter-defaults.tsx",
    );

    expect(code).toContain("first = props.title");
    expect(code).toContain("last = props.title");
    expect(code).toContain("props.title");
  });

  it("rewrites props inside class expressions and loop bodies", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const Formatter = class Formatter {
          static label = title;
          format() {
            return title;
          }
        };

        for (let index = 0; index < 1; index++) {
          console.log(title);
        }

        return <p>{Formatter.label}{title}</p>;
      }`,
      "class-and-loop-prop-scopes.tsx",
    );

    expect(code).toContain("static label = props.title");
    expect(code).toContain("return props.title");
    expect(code).toContain("console.log(props.title)");
  });

  it("keeps explicit JSX keys that depend on the map index", () => {
    const code = transformVynnOxc(
      `function List() {
        return <ul>{items.map((item, index) =>
          <li key={index}>{item.label}</li>
        )}</ul>;
      }`,
      "index-keyed-map.tsx",
    );

    expect(code).toContain("_$for");
    expect(code).toContain("index");
    expect(code).toContain("item.value.label");
  });
});
