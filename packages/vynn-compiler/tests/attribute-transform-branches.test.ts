import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("JSX attribute transform branches", () => {
  it("evaluates expression refs once and supports capture-phase double-click events", () => {
    const code = transformVynnOxc(
      `function Input() {
        return <input
          ref={createRef()}
          onDoubleClickCapture={handleDoubleClick}
          aria-label={label}
          disabled
        />;
      }`,
      "attribute-branches.tsx",
    );

    expect(code).toContain("createRef()");
    expect(code).toContain("typeof");
    expect(code).toContain("_$on");
    expect(code).toContain('"dblclick"');
    expect(code).toContain("true");
    expect(code).toContain("_$attr");
    expect(code).toContain('"aria-label"');
    expect(code).toContain("disabled");
  });
  it("lowers spread attributes, skips key metadata, and assigns identifier refs", () => {
    const code = transformVynnOxc(
      `function Input(props) {
        return <input
          {...props}
          key="internal-row-key"
          ref={inputRef}
          aria-label="Search"
          disabled
        />;
      }`,
      "spread-key-ref-branches.tsx",
    );

    expect(code).toContain("_$spread");
    expect(code).toContain("typeof inputRef");
    expect(code).toContain("inputRef");
    expect(code).toContain("aria-label=");
    expect(code).toContain("disabled=");
    expect(code).toContain("Search");
    expect(code).not.toContain("internal-row-key");
  });
});
