import { describe, expect, it } from "vitest";

import { transformVynnOxc, transformVynnOxcWithMap } from "../src/index.ts";

describe("compiler-managed state prototype", () => {
  it("transforms direct state reads and writes in a non-JSX TypeScript module", () => {
    const result = transformVynnOxcWithMap(
      `let count = $state(0);
count++;
count += 2;
export function readCount() {
  return count;
}`,
      "counter.ts",
    );

    expect(result.code).toContain("let _vynn_state_count = $state(0)");
    expect(result.code).toContain("_vynn_state_count.value++");
    expect(result.code).toContain("_vynn_state_count.value += 2");
    expect(result.code).toContain("return _vynn_state_count.value");
    expect(result.map).not.toBeNull();
  });

  it("keeps shadowed parameters separate from the managed binding", () => {
    const code = transformVynnOxc(
      `let value = $state(0);
function identity(value: number) {
  return value;
}
function read() {
  return value;
}`,
      "shadowing.ts",
    );

    expect(code).toContain("function identity(value: number)");
    expect(code).toContain("return value");
    expect(code).toContain("return _vynn_state_value.value");
  });

  it("rewrites object shorthand into an explicit property value", () => {
    const code = transformVynnOxc(
      `let value = $state(0);
export const snapshot = () => ({ value });`,
      "snapshot.ts",
    );

    expect(code).toContain("value: _vynn_state_value.value");
  });

  it("supports cross-module consumption through an exported facade", () => {
    const code = transformVynnOxc(
      `let count = $state(0);
export const counter = {
  get value() {
    return count;
  },
  set value(next: number) {
    count = next;
  },
  increment() {
    count++;
  },
};`,
      "counter.ts",
    );

    expect(code).toContain("get value()");
    expect(code).toContain("return _vynn_state_count.value");
    expect(code).toContain("_vynn_state_count.value = next");
    expect(code).toContain("_vynn_state_count.value++");
  });

  it("rejects direct exports of managed state bindings", () => {
    expect(() => transformVynnOxc(
      "export let count = $state(0);",
      "counter.ts",
    )).toThrow(/Directly exporting compiler-managed state is not supported/);
  });

  it("rejects TypeScript type queries that refer to managed state", () => {
    expect(() => transformVynnOxc(
      `let count = $state(0);
type Count = typeof count;`,
      "counter.ts",
    )).toThrow(/Type queries using compiler-managed state "count" are not supported/);
  });

  it("leaves ordinary non-JSX modules untouched", () => {
    const source = "export const answer = 42;\n";
    expect(transformVynnOxc(source, "answer.ts")).toBe(source);
  });

  it("still combines the state transform with JSX lowering", () => {
    const code = transformVynnOxc(
      `function Counter() {
  let count = $state(0);
  return <button onClick={() => count++}>{count}</button>;
}`,
      "counter.tsx",
    );

    expect(code).toContain("_vynn_state_count.value++");
    expect(code).toContain("_vynn_state_count.value");
    expect(code).toContain("_$template");
  });
});
