import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("compiler fallback runtime paths", () => {
  it("lowers event handlers on elements that use the regular template path", () => {
    const code = transformVynnOxc(
      `function Form() {
        return (
          <textarea
            onInput={(event) => save(event)}
            onInputCapture={(event) => capture(event)}
          />
        );
      }`,
      "textarea-event-fallback.tsx",
    );

    expect(code.match(/_\$on\(/g)).toHaveLength(2);
    expect(code).toContain('"input"');
    expect(code).toContain("save(event)");
    expect(code).toContain("capture(event)");
    expect(code).toContain("true");
  });

  it("captures earlier text children before creating a later host child", () => {
    const code = transformVynnOxc(
      `function Card(props) {
        return <section>{props.children}</section>;
      }

      function Page() {
        return <Card>Before <span>after</span></Card>;
      }`,
      "component-child-order.tsx",
    );

    expect(code).toContain("get children()");
    expect(code).toMatch(/const _child\w* = "Before "/);
    expect(code).toContain("<span>after</span>");
  });

  it("transforms nested components and lazy JSX initializers in exported ordinary functions", () => {
    const code = transformVynnOxc(
      `export function render(url) {
        if (url) {
          function Page() {
            return <main>{url}</main>;
          }

          const create = () => <Page />;
          return create();
        }

        return null;
      }`,
      "exported-render-function.tsx",
    );

    expect(code).toContain("export function render");
    expect(code).toContain("_$cmpnt");
    expect(code).toContain("function Page");
    expect(code).toContain("const create");
    expect(code).toContain("_$insert");
  });
});
