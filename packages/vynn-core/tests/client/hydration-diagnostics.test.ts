// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  diagnoseHydrationAttribute,
  isHydrationElementCompatible,
  synchronizeHydrationText,
} from "../../src/client/hydration-diagnostics";

describe("client/hydration-diagnostics.ts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reuses an element when its tag and namespace match", () => {
    const element = document.createElement("section");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(
      isHydrationElementCompatible(
        element,
        "section",
        "http://www.w3.org/1999/xhtml",
      ),
    ).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("removes an incompatible server element so the client can replace it", () => {
    const parent = document.createElement("main");
    const element = document.createElement("span");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    parent.append(element);

    expect(
      isHydrationElementCompatible(
        element,
        "div",
        "http://www.w3.org/1999/xhtml",
      ),
    ).toBe(false);

    expect(element.parentNode).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("reports missing server elements", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(
      isHydrationElementCompatible(
        undefined,
        "button",
        "http://www.w3.org/1999/xhtml",
      ),
    ).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("diagnoses attribute differences only for claimed elements", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unclaimed = document.createElement("div");
    diagnoseHydrationAttribute(unclaimed, "title", "client");
    expect(warn).not.toHaveBeenCalled();

    const claimed = document.createElement("div");
    claimed.setAttribute("title", "server");
    expect(
      isHydrationElementCompatible(
        claimed,
        "div",
        "http://www.w3.org/1999/xhtml",
      ),
    ).toBe(true);

    diagnoseHydrationAttribute(claimed, "title", "client");

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Hydration mismatch: expected attribute"),
      claimed,
    );
  });

  it("synchronizes text nodes without replacing their identity", () => {
    const text = document.createTextNode("Server text");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(synchronizeHydrationText(text, "Client text")).toBe(true);
    expect(text.data).toBe("Client text");
    expect(warn).toHaveBeenCalledOnce();

    expect(synchronizeHydrationText(undefined, "New text")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
