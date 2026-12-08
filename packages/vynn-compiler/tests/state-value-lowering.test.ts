import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("synchronous $state specialization", () => {
  it("routes direct value initializers through the lightweight runtime", () => {
    const code = transformVynnOxc(
      `import { $state } from "vynn";

      export function Counter() {
        const count = $state(0);
        return <button onClick={() => count.value++}>{count.value}</button>;
      }`,
      "counter.tsx",
    );

    expect(code).toContain('from "vynn/internal/state"');
    expect(code).toContain("createStateValue");
    expect(code).toMatch(/stateValue\(0\)/);
    expect(code).not.toMatch(/\$state\(0\)/);
  });

  it("specializes calls in modules without JSX", () => {
    const code = transformVynnOxc(
      `import { $state as state } from "vynn";
      export const count = state(1);`,
      "state-only.ts",
    );

    expect(code).toContain('from "vynn/internal/state"');
    expect(code).toContain("createStateValue");
    expect(code).toMatch(/stateValue\(1\)/);
    expect(code).not.toMatch(/state\(1\)/);
  });

  it("preserves function and async initializer calls", () => {
    const source = `import { $state } from "vynn";
      export const sync = $state(() => 1);
      export const async = $state(async () => 1);`;

    expect(transformVynnOxc(source, "function-state.ts")).toBe(source);
  });

  it("specializes no-argument state while preserving generic type arguments", () => {
    const code = transformVynnOxc(
      `import { $state } from "vynn";
      export const error = $state<Error | undefined>();`,
      "undefined-state.ts",
    );

    expect(code).toContain("createStateValue");
    expect(code).toContain("Error | undefined");
    expect(code).toContain("void 0");
    expect(code).not.toContain("$state<Error | undefined>()");
  });

  it("does not specialize a shadowed imported binding", () => {
    const source = `import { $state } from "vynn";
      export function create($state: (value: number) => number) {
        return $state(0);
      }`;

    expect(transformVynnOxc(source, "shadowed-state.ts")).toBe(source);
  });

  it("does not specialize expressions that may evaluate to functions", () => {
    const source = `import { $state } from "vynn";
      declare const maybeCallable: number | (() => number);
      export const value = $state(maybeCallable);
      export const called = $state(createValue());`;

    expect(transformVynnOxc(source, "unknown-state.ts")).toBe(source);
  });
});
