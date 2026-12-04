// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import {
  areHydrationClaimsDisabled,
  claimHydrationElement,
  claimHydrationText,
  diagnoseHydrationAttribute,
  finishServerRenderedLazy,
  getServerRenderedHydrationScopeRange,
  getServerRenderedLazyRange,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  isHydrating,
  runAfterHydration,
  synchronizeHydrationText,
  withHydrationClaimsDisabled,
  withServerRenderedHydrationScope,
  withServerRenderedLazy,
} from "../../src/client/hydration-runtime";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("hydration runtime facade without installed services", () => {
  it("keeps hydration queries and claims inert", () => {
    const element = document.createElement("div");
    const text = document.createTextNode("server");

    expect(areHydrationClaimsDisabled()).toBe(false);
    expect(isHydrationClaimActive()).toBe(false);
    expect(isHydrating()).toBe(false);
    expect(claimHydrationElement()).toBeUndefined();
    expect(claimHydrationText()).toBeUndefined();
    expect(isHydrationElementCompatible(element, "div", element.namespaceURI ?? "")).toBe(false);
    expect(synchronizeHydrationText(text, "client")).toBe(false);
    expect(text.data).toBe("server");

    diagnoseHydrationAttribute(element, "title", "client");
    expect(getServerRenderedLazyRange("missing")).toBeUndefined();
    finishServerRenderedLazy("missing");
    expect(getServerRenderedHydrationScopeRange("missing")).toBeUndefined();
  });

  it("runs lazy work in a dedicated transparent owner", () => {
    const parent = createOwner(null);
    const lazyOwners: ReturnType<typeof getOwner>[] = [];

    try {
      const result = runWithOwner(parent, () =>
        withServerRenderedLazy("client-only", () => {
          lazyOwners.push(getOwner());
          return "rendered";
        }),
      );

      expect(result).toBe("rendered");
      const lazyOwner = lazyOwners[0];
      expect(lazyOwner).toBeDefined();
      expect(lazyOwner).not.toBe(parent);
      expect(lazyOwner?.parent).toBe(parent);
      expect(lazyOwner?.id).toBeUndefined();
      expect(lazyOwner?.identityOwner).toBe(parent);
    } finally {
      disposeOwner(parent);
    }
  });

  it("uses the current or supplied owner for fallback callbacks", () => {
    const currentOwner = createOwner(null);
    const scopeOwner = createOwner(null);
    const afterHydrationOwners: ReturnType<typeof getOwner>[] = [];
    const scopeCallbackOwners: ReturnType<typeof getOwner>[] = [];

    try {
      runWithOwner(currentOwner, () => {
        runAfterHydration(() => {
          afterHydrationOwners.push(getOwner());
        });
      });

      withServerRenderedHydrationScope("client-only", scopeOwner, () => {
        scopeCallbackOwners.push(getOwner());
      });

      expect(afterHydrationOwners[0]).toBe(currentOwner);
      expect(scopeCallbackOwners[0]).toBe(scopeOwner);
    } finally {
      disposeOwner(scopeOwner);
      disposeOwner(currentOwner);
    }
  });

  it("restores the disabled-claims depth after a callback throws", () => {
    const failure = new Error("detached work failed");

    expect(() =>
      withHydrationClaimsDisabled(() => {
        expect(areHydrationClaimsDisabled()).toBe(true);
        throw failure;
      }),
    ).toThrow(failure);

    expect(areHydrationClaimsDisabled()).toBe(false);
  });
});
