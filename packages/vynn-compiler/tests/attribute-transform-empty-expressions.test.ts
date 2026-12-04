import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("unsupported JSX attribute values", () => {
  it("skips non-expression refs and event attributes without handlers", () => {
    const code = transformVynnOxc(
      `function Page(props: { label: string }) {
        return <button title={props.label} ref="not-a-ref" onFocus />;
      }`,
      "unsupported-attributes.tsx",
    );

    expect(code).toContain("_$attr");
    expect(code).not.toContain("_$on");
  });
});
