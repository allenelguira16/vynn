import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("deep component prop analysis branches", () => {
  it("keeps a prop assigned as the target of a for-of loop as a mutable local", () => {
    const code = transformVynnOxc(
      `function Counter({ count }) {
        for (count of values) {
          console.log(count);
        }
        return <p>{count}</p>;
      }`,
      "for-of-prop-target.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("for (count of values)");
    expect(code).toContain("console.log(count)");
  });

  it("keeps prop writes inside switch cases and catch blocks as mutable locals", () => {
    const code = transformVynnOxc(
      `function Counter({ count, mode }) {
        switch (mode) {
          case "set":
            count = 2;
            break;
          default:
            count++;
        }

        try {
          run();
        } catch (error) {
          count += error.amount;
        }

        return <p>{count}</p>;
      }`,
      "switch-catch-prop-writes.tsx",
    );

    expect(code).toContain("let count = props.count");
    expect(code).toContain("switch (props.mode)");
    expect(code).toContain("count = 2");
    expect(code).toContain("count++");
    expect(code).toContain("catch(error)");
    expect(code).toContain("count += error.amount");
  });

  it("rewrites outer prop reads in nested function parameter patterns", () => {
    const code = transformVynnOxc(
      `function Field({ field, fallback }) {
        const read = ({ [field]: value = fallback }) => value;
        return <p>{read(record)}</p>;
      }`,
      "nested-function-parameter-pattern.tsx",
    );

    expect(code).toContain("props.field");
    expect(code).toContain("props.fallback");
    expect(code).toContain("[props.field]");
  });
});
