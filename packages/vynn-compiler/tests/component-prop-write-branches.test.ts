import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("component prop rewrite branch cases", () => {
  it("keeps props written inside classic for loops as mutable locals", () => {
    const source = [
      "function Counter({ count }) {",
      "  for (let index = 0; index < 2; index++) {",
      "    count += index;",
      "  }",
      "  return <p>{count}</p>;",
      "}",
    ].join("\n");
    const code = transformVynnOxc(source, "for-loop-prop-write.tsx");

    expect(code).toContain("let count = props.count");
    expect(code).toContain("for (let index = 0; index < 2; index++)");
    expect(code).toContain("count += index");
  });

  it("keeps props written inside for-in loops as mutable locals", () => {
    const source = [
      "function Counter({ count }) {",
      "  for (const key in values) {",
      "    count = key.length;",
      "  }",
      "  return <p>{count}</p>;",
      "}",
    ].join("\n");
    const code = transformVynnOxc(source, "for-in-prop-write.tsx");

    expect(code).toContain("let count = props.count");
    expect(code).toContain("for (const key in values)");
    expect(code).toContain("count = key.length");
  });

  it("handles a written defaulted prop alongside object-rest props", () => {
    const source = [
      "function Counter({ count = 1, ...attributes }) {",
      "  count--;",
      "  return <button {...attributes}>{count}</button>;",
      "}",
    ].join("\n");
    const code = transformVynnOxc(source, "defaulted-rest-prop-write.tsx");

    expect(code).toContain("let count =");
    expect(code).toContain("count--");
    expect(code).toContain("_$spread");
    expect(code).toContain("getCount");
  });

  it("preserves computed literal keys when generating object-rest exclusions", () => {
    const source = [
      'function Button({ ["data-id"]: id, ...attributes }) {',
      "  return <button id={id} {...attributes} />;",
      "}",
    ].join("\n");
    const code = transformVynnOxc(source, "computed-literal-rest-props.tsx");

    expect(code).toContain("props[");
    expect(code).toContain("data-id");
    expect(code).toContain("_$spread");
    expect(code).toMatch(/\.\.\.[A-Za-z_$][\\w$]*/);
  });

  it("does not treat computed property writes as prop binding reassignment", () => {
    const code = transformVynnOxc(
      `function Card({ record, field }) {
        record[field] = "updated";
        return <p>{record[field]}</p>;
      }`,
      "computed-property-mutation.tsx",
    );

    expect(code).toContain("props.record[props.field] =");
    expect(code).not.toContain("let record =");
  });

  it("keeps props assigned through a rest target as mutable locals", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        ([...count] = values);
        return <p>{count.length}</p>;
      }`,
      "rest-write.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("[...count] = values");
  });

  it("rewrites defaults in destructuring assignment targets", () => {
    const code = transformVynnOxc(
      `function Counter({ count, fallback }) {
        ([count = fallback] = values);
        return <p>{count}</p>;
      }`,
      "assignment-default-write.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("[count = props.fallback] = values");
  });

});
