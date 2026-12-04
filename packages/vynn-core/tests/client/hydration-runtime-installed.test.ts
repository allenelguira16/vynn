// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import {
  areHydrationClaimsDisabled,
  claimHydrationElement,
  claimHydrationText,
  diagnoseHydrationAttribute,
  finishServerRenderedLazy,
  getServerRenderedHydrationScopeRange,
  getServerRenderedLazyRange,
  installHydrationRuntime,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  isHydrating,
  runAfterHydration,
  synchronizeHydrationText,
  withHydrationClaimsDisabled,
  withServerRenderedHydrationScope,
  withServerRenderedLazy,
} from "../../src/client/hydration-runtime";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import type {
  ServerRenderedHydrationScopeRange,
  ServerRenderedLazyRange,
} from "../../src/client/hydration-runtime";

describe("hydration runtime facade with installed services", () => {
  it("delegates hydration queries, claims, ranges, and scoped work", () => {
    const element = document.createElement("section");
    const text = document.createTextNode("server");
    const lazyRange: ServerRenderedLazyRange = {
      start: document.createTextNode(""),
      end: document.createTextNode(""),
      nodes: [element],
    };
    const scopeRange: ServerRenderedHydrationScopeRange = {
      start: document.createTextNode(""),
      end: document.createTextNode(""),
    };
    const scopeOwner = createOwner(null);
    const seen: string[] = [];
    const runtime = {
      isClaimActive: vi.fn(() => true),
      isHydrating: vi.fn((waitForLazy = true) => waitForLazy),
      claimElement: vi.fn(<T extends Element>() => element as unknown as T),
      claimText: vi.fn(() => text),
      isElementCompatible: vi.fn(() => true),
      synchronizeText: vi.fn((node: Text | undefined, expectedText: string): node is Text => {
        if (!node) return false;
        node.data = expectedText;
        return true;
      }),
      diagnoseAttribute: vi.fn(),
      withServerRenderedLazy: vi.fn((_id: string, callback: () => unknown) => callback()),
      getServerRenderedLazyRange: vi.fn(() => lazyRange),
      finishServerRenderedLazy: vi.fn(),
      withServerRenderedHydrationScope: vi.fn(
        (_id: string, owner: typeof scopeOwner, callback: () => unknown) =>
          runWithOwner(owner, callback),
      ),
      getServerRenderedHydrationScopeRange: vi.fn(() => scopeRange),
      runAfterHydration: vi.fn((callback: () => unknown, _waitForLazy?: boolean) => callback()),
    };

    installHydrationRuntime(runtime as unknown as Parameters<typeof installHydrationRuntime>[0]);

    try {
      expect(isHydrationClaimActive()).toBe(true);
      expect(isHydrating()).toBe(true);
      expect(isHydrating(false)).toBe(false);
      expect(claimHydrationElement()).toBe(element);
      expect(claimHydrationText()).toBe(text);
      expect(isHydrationElementCompatible(element, "section", element.namespaceURI ?? "")).toBe(true);
      expect(synchronizeHydrationText(text, "client")).toBe(true);
      expect(text.data).toBe("client");

      diagnoseHydrationAttribute(element, "title", "client");
      expect(runtime.diagnoseAttribute).toHaveBeenCalledOnce();

      expect(withServerRenderedLazy("lazy-a", () => "lazy-result")).toBe("lazy-result");
      expect(runtime.withServerRenderedLazy).toHaveBeenCalledWith("lazy-a", expect.any(Function));
      expect(getServerRenderedLazyRange("lazy-a")).toBe(lazyRange);
      finishServerRenderedLazy("lazy-a");
      expect(runtime.finishServerRenderedLazy).toHaveBeenCalledWith("lazy-a");

      const scopeResult = withServerRenderedHydrationScope("scope-a", scopeOwner, () => {
        seen.push("scope");
        return "scope-result";
      });
      expect(scopeResult).toBe("scope-result");
      expect(runtime.withServerRenderedHydrationScope).toHaveBeenCalledWith(
        "scope-a",
        scopeOwner,
        expect.any(Function),
      );
      expect(getServerRenderedHydrationScopeRange("scope-a")).toBe(scopeRange);

      runAfterHydration(() => seen.push("after"), false);
      expect(runtime.runAfterHydration).toHaveBeenCalledWith(expect.any(Function), false);
      expect(seen).toEqual(["scope", "after"]);
    } finally {
      disposeOwner(scopeOwner);
    }
  });

  it("prevents disabled detached work from reaching installed hydration services", () => {
    const runtime = {
      isClaimActive: vi.fn(() => true),
      isHydrating: vi.fn(() => true),
      claimElement: vi.fn(() => document.createElement("div")),
      claimText: vi.fn(() => document.createTextNode("server")),
      isElementCompatible: vi.fn(() => true),
      synchronizeText: vi.fn(() => true),
      diagnoseAttribute: vi.fn(),
      withServerRenderedLazy: vi.fn((_id: string, callback: () => unknown) => callback()),
      getServerRenderedLazyRange: vi.fn(() => undefined),
      finishServerRenderedLazy: vi.fn(),
      withServerRenderedHydrationScope: vi.fn(
        (_id: string, _owner: ReturnType<typeof createOwner>, callback: () => unknown) => callback(),
      ),
      getServerRenderedHydrationScopeRange: vi.fn(() => undefined),
      runAfterHydration: vi.fn((callback: () => unknown) => callback()),
    };
    installHydrationRuntime(runtime as unknown as Parameters<typeof installHydrationRuntime>[0]);

    const element = document.createElement("div");
    const text = document.createTextNode("server");

    withHydrationClaimsDisabled(() => {
      expect(areHydrationClaimsDisabled()).toBe(true);
      expect(isHydrationClaimActive()).toBe(false);
      expect(isHydrating()).toBe(false);
      expect(claimHydrationElement()).toBeUndefined();
      expect(claimHydrationText()).toBeUndefined();
      expect(isHydrationElementCompatible(element, "div", element.namespaceURI ?? "")).toBe(false);
      expect(synchronizeHydrationText(text, "client")).toBe(false);
      diagnoseHydrationAttribute(element, "title", "client");
    });

    expect(areHydrationClaimsDisabled()).toBe(false);
    expect(runtime.isClaimActive).not.toHaveBeenCalled();
    expect(runtime.isHydrating).not.toHaveBeenCalled();
    expect(runtime.claimElement).not.toHaveBeenCalled();
    expect(runtime.claimText).not.toHaveBeenCalled();
    expect(runtime.isElementCompatible).not.toHaveBeenCalled();
    expect(runtime.synchronizeText).not.toHaveBeenCalled();
    expect(runtime.diagnoseAttribute).not.toHaveBeenCalled();
  });
});
