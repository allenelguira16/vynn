import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX attribute transform guard branches", () => {
  it("ignores ref and event attributes with unsupported literal values", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string }) {
        return (
          <textarea ref="legacy-ref" onInput="legacy-handler" title={props.label} />
        );
      }`,
      "unsupported-attribute-values.tsx",
    );

    expect(code).not.toContain("legacy-ref");
    expect(code).not.toContain("legacy-handler");
    expect(code).not.toContain("_$on");
  });

  it("skips valueless ref and event attributes while preserving valueless HTML attributes", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <textarea ref onInput title />;
      }`,
      "valueless-attribute-values.tsx",
    );

    expect(code).not.toContain("_$on");
    expect(code).not.toContain("onInput");
    expect(code).toContain("title");
  });
});
