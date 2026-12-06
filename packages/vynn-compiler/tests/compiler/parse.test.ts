import { describe, expect, it } from "vitest";

import { parseVynnModule } from "../../src/compiler/parse.ts";

describe("Vynn module parser", () => {
  it("preserves comment offsets and source locations for the printer", () => {
    const source = `// leading comment
/* block comment */
function Page() {
  return <main />;
}
`;
    const parsed = parseVynnModule(source, "comments.tsx");

    expect(parsed.comments).toHaveLength(2);
    expect(parsed.comments[0]).toMatchObject({
      type: "Line",
      value: " leading comment",
      start: 0,
      end: 18,
      loc: {
        start: { line: 1, column: 0 },
        end: { line: 1, column: 18 },
      },
    });
    expect(source.slice(parsed.comments[1]!.start, parsed.comments[1]!.end)).toBe(
      "/* block comment */",
    );
  });
});
