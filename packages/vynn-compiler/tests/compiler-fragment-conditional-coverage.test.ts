import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("compiler fragment and conditional coverage", () => {
  it("serializes nested fragments inside static host templates", () => {
    const code = transformVynnOxc(
      `function Page() {
        return (
          <main>
            <>
              <strong>Nested</strong>
              <>
                <em>Fragment</em>
              </>
            </>
          </main>
        );
      }`,
      "nested-static-fragment.tsx",
    );

    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("Nested");
    expect(code).toContain("Fragment");
  });

  it("lowers nested fragments containing dynamic expressions", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <div>{() => <><>{props.title}</><strong>After</strong></>}</div>;
      }`,
      "nested-dynamic-fragment.tsx",
    );

    expect(code).toContain("_$nodes");
    expect(code).toContain("props.title");
    expect(code).toContain("After");
  });

  it("preserves bare boolean attributes in nested head metadata groups", () => {
    const code = transformVynnOxc(
      `function Document() {
        return <>
          <head>
            <meta name="description" content="Vynn" data-enabled />
          </head>
          <main>Document</main>
        </>;
      }`,
      "head-boolean-attribute.tsx",
    );

    expect(code).toContain("_$registerHeadGroup");
    expect(code).toContain('get "data-enabled"()');
    expect(code).toContain("return true");
  });

  it("normalizes scalar conditional branches to text or empty nodes", () => {
    const code = transformVynnOxc(
      `function Page(props) {
        return <div>
          {props.ready ? "Ready" : <span>Waiting</span>}
          {props.count ? 42 : <span>Unknown</span>}
          {props.enabled ? true : <span>Disabled</span>}
          {props.value ? null : <span>Empty</span>}
        </div>;
      }`,
      "scalar-conditional-branches.tsx",
    );

    expect(code).toContain("_$if");
    expect(code).toContain('"Ready"');
    expect(code).toContain("42");
    expect(code).toContain("false");
    expect(code).toContain("null");
    expect(code).toContain("Waiting");
    expect(code).toContain("Unknown");
    expect(code).toContain("Disabled");
    expect(code).toContain("Empty");
  });
});
