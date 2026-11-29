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

  it("inherits a mode in child scopes and allows a local override", () => {
    runWithRuntimeContextRoot(() => {
      setRenderMode("async");

      runWithRuntimeContextScope(() => {
        expect(getRenderMode()).toBe("async");
        setRenderMode("stream");
        expect(getRenderMode()).toBe("stream");
      });

      expect(getRenderMode()).toBe("async");
    });
  });

  it("does not leak a mode into a fresh runtime root", () => {
    runWithRuntimeContextRoot(() => {
      setRenderMode("sync");
      expect(getRenderMode()).toBe("sync");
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
