// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import {
  INTERNAL_RANGE_END_MARKER,
  INTERNAL_RANGE_START_MARKER,
} from "@vynn/render/internal/const";
import {
  isWithinInternalRange,
  removeInternalRangeMarkers,
} from "@vynn/render/internal/dom/internal-range";

describe("dom/internal-range.ts", () => {
  it("recognizes nodes between a pair of internal range markers", () => {
    const root = document.createElement("div");
    const start = document.createComment(INTERNAL_RANGE_START_MARKER);
    const content = document.createElement("span");
    const end = document.createComment(INTERNAL_RANGE_END_MARKER);
    const after = document.createElement("i");

    root.append(start, content, end, after);

    expect(isWithinInternalRange(content)).toBe(true);
    expect(isWithinInternalRange(after)).toBe(false);
  });

  it("handles nested ranges without mistaking the inner end for the outer end", () => {
    const root = document.createElement("div");
    const outerStart = document.createComment(INTERNAL_RANGE_START_MARKER);
    const section = document.createElement("section");
    const outerEnd = document.createComment(INTERNAL_RANGE_END_MARKER);
    const innerStart = document.createComment(INTERNAL_RANGE_START_MARKER);
    const content = document.createElement("span");
    const innerEnd = document.createComment(INTERNAL_RANGE_END_MARKER);
    const after = document.createElement("footer");

    section.append(innerStart, content, innerEnd);
    root.append(outerStart, section, outerEnd, after);

    expect(isWithinInternalRange(content)).toBe(true);
    expect(isWithinInternalRange(section)).toBe(true);
    expect(isWithinInternalRange(after)).toBe(false);
  });

  it("does not classify unrelated siblings as internal content", () => {
    const root = document.createElement("div");
    const before = document.createElement("span");
    const after = document.createElement("span");

    root.append(before, after);

    expect(isWithinInternalRange(before)).toBe(false);
    expect(isWithinInternalRange(after)).toBe(false);
  });

  it("removes range markers recursively while preserving managed nodes", () => {
    const root = document.createElement("div");
    const start = document.createComment(INTERNAL_RANGE_START_MARKER);
    const section = document.createElement("section");
    const innerStart = document.createComment(INTERNAL_RANGE_START_MARKER);
    const innerText = document.createTextNode("content");
    const innerEnd = document.createComment(INTERNAL_RANGE_END_MARKER);
    const end = document.createComment(INTERNAL_RANGE_END_MARKER);

    section.append(innerStart, innerText, innerEnd);
    root.append(start, section, end);

    removeInternalRangeMarkers(root);

    expect(root.childNodes).toHaveLength(1);
    expect(section.childNodes).toHaveLength(1);
    expect(section.firstChild).toBe(innerText);
    expect(root.textContent).toBe("content");
  });
});
