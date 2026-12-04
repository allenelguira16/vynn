import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("component prop attribute fallback branches", () => {
  it("preserves component prop spreads and lowers literal values to getters", () => {
    const code = transformVynnOxc(
      `function Card(props) {
        return <p>{props.title}</p>;
      }

      function Page(props) {
        return <Card {...props} title="Hello" />;
      }`,
      "component-prop-spread-literal.tsx",
    );

    expect(code).toContain("...props,");
    expect(code).toContain("get title()");
    expect(code).toContain('return "Hello"');
  });

  it("ignores component refs that are not expression containers", () => {
    const code = transformVynnOxc(
      `function Card() {
        return <main>Card</main>;
      }

      function Page() {
        return <>
          <Card ref />
          <Card ref="not-an-expression" />
        </>;
      }`,
      "component-invalid-refs.tsx",
    );

    expect(code).toContain("Card({})");
    expect(code).not.toContain("get ref()");
  });
});
