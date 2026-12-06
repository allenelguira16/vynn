import { describe, expect, it } from "vitest";

import { normalizeEventAttribute } from "../../src/compiler/host-element-lowerer.ts";

describe("host element lowering", () => {
  it("normalizes standard and double-click event prop names", () => {
    expect(normalizeEventAttribute("onClick")).toEqual({
      name: "click",
      capture: false,
    });
    expect(normalizeEventAttribute("onDoubleClick")).toEqual({
      name: "dblclick",
      capture: false,
    });
  });

  it("preserves capture-phase event listeners", () => {
    expect(normalizeEventAttribute("onClickCapture")).toEqual({
      name: "click",
      capture: true,
    });
    expect(normalizeEventAttribute("onDoubleClickCapture")).toEqual({
      name: "dblclick",
      capture: true,
    });
  });

  it("does not treat lowercase DOM attributes as event props", () => {
    expect(normalizeEventAttribute("onclick")).toBeNull();
    expect(normalizeEventAttribute("onblur")).toBeNull();
    expect(normalizeEventAttribute("on")).toBeNull();
  });
});
