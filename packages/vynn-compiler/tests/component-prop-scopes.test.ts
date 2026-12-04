import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("component prop scope analysis", () => {
  it("keeps switch-case lexical bindings local to the switch", () => {
    const code = transformVynnOxc(
      `function Card({ title, mode }) {
        switch (mode) {
          case "local":
            const title = "Local title";
            console.log(title);
            break;
          default:
            console.log("Default");
        }
        return <p>{title}</p>;
      }`,
      "switch-props.tsx",
    );

    expect(code).toContain("props.mode");
    expect(code).toContain('const title = "Local title"');
    expect(code).toContain("console.log(title)");
    expect(code).toContain("props.title");
  });

  it("does not rewrite a catch parameter that shadows a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        try {
          throw "local";
        } catch (title) {
          console.log(title);
        }
        return <p>{title}</p>;
      }`,
      "catch-props.tsx",
    );

    expect(code).toContain("catch(title)");
    expect(code).toContain("console.log(title)");
    expect(code).toContain("props.title");
  });

  it("does not rewrite loop-local bindings that shadow a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        for (const title of titles) {
          console.log(title);
        }
        return <p>{title}</p>;
      }`,
      "loop-props.tsx",
    );

    expect(code).toContain("for (const title of titles)");
    expect(code).toContain("console.log(title)");
    expect(code).toContain("props.title");
  });

  it("keeps class names local when they share a name with a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        class title {
          static getName() {
            return title.name;
          }
        }
        return <p>{title}</p>;
      }`,
      "class-props.tsx",
    );

    expect(code).toContain("class title");
    expect(code).toContain("return title.name");
    expect(code).toContain("function Card({ title })");
    expect(code).toContain("() => title");
  });

  it("rewrites shorthand values without changing property keys", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const value = { title };
        return <p>{value.title}{title}</p>;
      }`,
      "shorthand-props.tsx",
    );

    expect(code).toContain("title: props.title");
    expect(code).toContain("value.title");
  });

  it("does not treat a property mutation as a write to the prop binding", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const record = {};
        record.title = title;
        return <p>{title}</p>;
      }`,
      "property-mutation.tsx",
    );

    expect(code).toContain("record.title = props.title");
    expect(code).not.toContain("let title =");
  });

  it("keeps props assigned through array destructuring as mutable locals", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        ([count] = [2]);
        return <p>{count}</p>;
      }`,
      "array-write.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("[count] = [2]");
    expect(code).not.toContain("props.count =");
  });

  it("keeps props assigned through object patterns as mutable locals", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        ({ value: count } = source);
        return <p>{count}</p>;
      }`,
      "object-write.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("value: count");
    expect(code).toContain("= source");
  });

  it("rewrites computed property expressions in nested destructuring", () => {
    const code = transformVynnOxc(
      `function Field({ field, data: { value } }) {
        return <p>{value}{field}</p>;
      }`,
      "computed-pattern-expression.tsx",
    );

    expect(code).toContain("props.field");
    expect(code).toContain("props.data.value");
  });

  it("leaves destructuring untouched when a direct body binding conflicts", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        const title = "local";
        return <p>{title}</p>;
      }`,
      "conflicting-prop.tsx",
    );

    expect(code).toContain("function Card({ title })");
    expect(code).toContain('const title = "local"');
  });

  it("preserves directive prologues when prop rewriting needs mutable locals", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        "use strict";
        count++;
        return <p>{count}</p>;
      }`,
      "directive-mutable-prop.tsx",
    );

    expect(code.indexOf('"use strict"')).toBeLessThan(code.indexOf("let count"));
    expect(code).toContain("count++");
  });

  it("does not rewrite noncomputed member property names", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        return <p>{record.title}{title}</p>;
      }`,
      "member-property-props.tsx",
    );

    expect(code).toContain("record.title");
    expect(code).toContain("props.title");
  });

  it("does not rewrite a label identifier that shares a name with a prop", () => {
    const code = transformVynnOxc(
      `function Card({ title }) {
        title: {
          break title;
        }
        return <p>{title}</p>;
      }`,
      "label-prop-name.tsx",
    );

    expect(code).toContain("title:");
    expect(code).toContain("break title");
    expect(code).toContain("props.title");
  });

});
