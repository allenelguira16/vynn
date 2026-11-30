import { describe, expect, it } from "vitest";

import {
  bindRuntimeContext,
  createRuntimeContext,
  getContext,
  getRuntimeContext,
  modifyContext,
  runWithRuntimeContext,
  runWithRuntimeContextRoot,
  runWithRuntimeContextScope,
  setContext,
  updateContext,
} from "../../src/runtime/context";

describe("runtime/context.ts", () => {
  it("runs callbacks inside the provided context", () => {
    const context = createRuntimeContext();

    runWithRuntimeContext(context, () => {
      expect(getRuntimeContext()).toBe(context);
    });
  });

  it("reuses the active context without changing nested context semantics", () => {
    const context = createRuntimeContext();

    runWithRuntimeContext(context, () => {
      expect(runWithRuntimeContext(context, getRuntimeContext)).toBe(context);

      const child = createRuntimeContext(context);
      runWithRuntimeContext(child, () => {
        expect(getRuntimeContext()).toBe(child);
      });

      expect(getRuntimeContext()).toBe(context);
    });

    expect(getRuntimeContext()).not.toBe(context);
  });

  it("keeps the active context when a same-context callback throws", () => {
    const context = createRuntimeContext();
    const failure = new Error("same context failed");

    expect(() => runWithRuntimeContext(context, () =>
      runWithRuntimeContext(context, () => {
        expect(getRuntimeContext()).toBe(context);
        throw failure;
      }),
    )).toThrow(failure);

    expect(getRuntimeContext()).not.toBe(context);
  });

  it("restores the previous context after execution", () => {
    const previous = getRuntimeContext();
    const context = createRuntimeContext();

    runWithRuntimeContext(context, () => {
      expect(getRuntimeContext()).toBe(context);
    });

    expect(getRuntimeContext()).toBe(previous);
  });

  it("restores the previous context when a callback throws", () => {
    const previous = getRuntimeContext();
    const context = createRuntimeContext();

    expect(() =>
      runWithRuntimeContext(context, () => {
        throw new Error("test error");
      }),
    ).toThrow("test error");

    expect(getRuntimeContext()).toBe(previous);
  });

  it("creates a child context scope", () => {
    const parent = getRuntimeContext();

    runWithRuntimeContextScope(() => {
      const child = getRuntimeContext();

      expect(child).not.toBe(parent);
      expect(child.parent).toBe(parent);
    });

    expect(getRuntimeContext()).toBe(parent);
  });

  it("inherits values and updates the nearest context frame", () => {
    runWithRuntimeContextRoot(() => {
      setContext("theme", "dark");

      runWithRuntimeContextScope(() => {
        expect(getContext("theme")).toBe("dark");

        setContext("theme", "light");
        expect(updateContext("theme", "contrast")).toBe(true);
        expect(getContext("theme")).toBe("contrast");

        expect(modifyContext("theme", (value: string) => value.length.toString())).toBe(true);
        expect(getContext("theme")).toBe("8");

        expect(updateContext("missing", "value")).toBe(false);
        expect(modifyContext("missing", () => "value")).toBe(false);
        expect(getContext("missing")).toBeUndefined();
      });

      expect(getContext("theme")).toBe("dark");
    });
  });

  it("captures the active context for callbacks that run later", () => {
    let readCaptured!: () => string | undefined;

    runWithRuntimeContextRoot(() => {
      setContext("request", "first");
      readCaptured = bindRuntimeContext(() => getContext<string>("request"));
    });

    runWithRuntimeContextRoot(() => {
      setContext("request", "second");
      expect(getContext("request")).toBe("second");
    });

    expect(readCaptured()).toBe("first");
  });

  it("starts a fresh root without inheriting parent values", () => {
    runWithRuntimeContextRoot(() => {
      setContext("root-only", true);

      runWithRuntimeContextRoot(() => {
        expect(getContext("root-only")).toBeUndefined();
      });

      expect(getContext("root-only")).toBe(true);
    });
  });

});
