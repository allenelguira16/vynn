import { describe, expect, it } from "vitest";

import {
  getRenderMode,
  setRenderMode,
} from "@vynn/render/internal/render/render-mode";
import { getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal/context/owner-context";
import { runWithOwnerScope, runWithRootOwnerScope } from "@vynn/reactivity/internal/life-cycle/owner-scope";

describe("render/render-mode.ts", () => {
  it("returns null until a mode is assigned", () => {
    runWithRootOwnerScope(() => {
      expect(getRenderMode()).toBeNull();
    });
  });

  it("inherits a string mode in child scopes and allows a local override", () => {
    runWithRootOwnerScope(() => {
      setRenderMode("string");

      runWithOwnerScope(() => {
        expect(getRenderMode()).toBe("string");
        setRenderMode("stream");
        expect(getRenderMode()).toBe("stream");
      });

      expect(getRenderMode()).toBe("string");
    });
  });

  it("does not leak a mode into a fresh runtime root", () => {
    runWithRootOwnerScope(() => {
      setRenderMode("string");
      expect(getRenderMode()).toBe("string");
    });

    runWithRootOwnerScope(() => {
      expect(getRenderMode()).toBeNull();
    });
  });

  it("restores the previous mode when a scoped render throws", () => {
    runWithRootOwnerScope(() => {
      const key = Symbol("mode-marker");
      setOwnerContext(key, "outer");

      expect(() =>
        runWithOwnerScope(() => {
          setOwnerContext(key, "inner");
          setRenderMode("stream");
          throw new Error("render failed");
        }),
      ).toThrow("render failed");

      expect(getOwnerContext(key)).toBe("outer");
      expect(getRenderMode()).toBeNull();
    });
  });
});
