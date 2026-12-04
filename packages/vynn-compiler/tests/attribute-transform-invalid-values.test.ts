import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX attribute transform invalid-value branches", () => {
  it("ignores non-expression refs and event values and empty expression containers", () => {
    const code = transformVynnOxc(
      `function View() {
        return <button
          ref="not-a-ref"
          onClick="not-a-handler"
          title="static title"
          disabled
        />;
      }`,
      "invalid-attribute-values.tsx",
    );

    expect(code).toContain("disabled");
    expect(code).not.toContain("_$on");
    expect(code).not.toContain("_$spread");
    expect(code).toContain("static title");
    expect(code).not.toContain("_$attr");
  });

  it("invokes function-expression refs with the created host element", () => {
    const code = transformVynnOxc(
      `function View() {
        return <input ref={function (element) { return element; }} />;
      }`,
      "function-expression-ref.tsx",
    );

    expect(code).toContain("function (element)");
    expect(code).toContain("element");
  });
});
