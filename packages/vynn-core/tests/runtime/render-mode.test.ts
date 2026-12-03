import { describe, expect, it } from "vitest";

import {
  getRenderMode,
  setRenderMode,
} from "../../src/runtime/render-mode";
import {
  getContext,
  runWithRuntimeContextRoot,
  runWithRuntimeContextScope,
  setContext,
} from "../../src/runtime/context";

describe("runtime/render-mode.ts", () => {
  it("returns null until a mode is assigned", () => {
    runWithRuntimeContextRoot(() => {
      expect(getRenderMode()).toBeNull();
    });
  });

  it("inherits a string mode in child scopes and allows a local override", () => {
    runWithRuntimeContextRoot(() => {
      setRenderMode("string");

      runWithRuntimeContextScope(() => {
        expect(getRenderMode()).toBe("string");
        setRenderMode("stream");
        expect(getRenderMode()).toBe("stream");
      });

      expect(getRenderMode()).toBe("string");
    });
  });

  it("does not leak a mode into a fresh runtime root", () => {
    runWithRuntimeContextRoot(() => {
      setRenderMode("string");
      expect(getRenderMode()).toBe("string");
    });

    runWithRuntimeContextRoot(() => {
      expect(getRenderMode()).toBeNull();
    });
  });

  it("restores the previous mode when a scoped render throws", () => {
    runWithRuntimeContextRoot(() => {
      const key = Symbol("mode-marker");
      setContext(key, "outer");

      expect(() =>
        runWithRuntimeContextScope(() => {
          setContext(key, "inner");
          setRenderMode("stream");
          throw new Error("render failed");
        }),
      ).toThrow("render failed");

      expect(getContext(key)).toBe("outer");
      expect(getRenderMode()).toBeNull();
    });
  });
});
