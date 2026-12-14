// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { createContext } from "../../src/components/provider-context";
import { lazy } from "../../src/components/lazy";
import {
  claimHydrationElement,
  claimHydrationText,
  finishServerRenderedLazy,
  getServerRenderedHydrationScopeRange,
  getServerRenderedLazyRange,
  isHydrationClaimActive,
  isHydrating,
  runAfterHydration,
  withHydration,
  withServerRenderedHydrationScope,
  withServerRenderedLazy,
} from "../../src/client/hydration";
import { appendOwnerIdentityID, createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $cmpnt } from "../../src/render/$cmpnt";
import { getRenderSlotMetadata } from "../../src/render/render-slot";
import { $text } from "../../src/render/$text";
import type { JSX } from "../../src/types/jsx";
import { hydrateToDOM } from "../../src/client/hydrate-to-dom";

describe("client lazy and scoped hydration", () => {
  it("hydrates sibling lazy boundaries independently and in either order", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--l:first--><p>First</p><!--/l:first-->" +
      "<!--l:second--><p>Second</p><!--/l:second-->" +
      "<span>Root</span>";

    const [first, second, rootNode] = Array.from(root.children);
    const secondText = second.firstChild;
    const firstText = first.firstChild;
    const rootText = rootNode.firstChild;

    withHydration(() => {
      expect(isHydrating()).toBe(true);

      const secondRange = getServerRenderedLazyRange("second");
      expect(secondRange?.nodes).toEqual([second]);
      expect(secondRange?.start.parentNode).toBe(root);
      expect(secondRange?.end.parentNode).toBe(root);

      // Resolve the second boundary first. It must claim only its own nodes.
      withServerRenderedLazy("second", () => {
        expect(isHydrationClaimActive()).toBe(true);
        expect(claimHydrationElement()).toBe(second);
        expect(claimHydrationText()).toBe(secondText);

        finishServerRenderedLazy("second");
        expect(isHydrationClaimActive()).toBe(false);
      });

      withServerRenderedLazy("first", () => {
        expect(claimHydrationElement()).toBe(first);
        expect(claimHydrationText()).toBe(firstText);
        finishServerRenderedLazy("first");
      });

      // Lazy claims must not move the root cursor.
      expect(claimHydrationElement()).toBe(rootNode);
      expect(claimHydrationText()).toBe(rootText);
    }, root);

    expect(isHydrating()).toBe(false);
  });

  it("keeps compiler hydration scopes separate from surrounding siblings", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--vynn:scope:start:scope-a--><i>Scoped</i>" +
      "<!--vynn:scope:end:scope-a--><b>Root</b>";

    const [scoped, rootNode] = Array.from(root.children);
    const scopeOwner = createOwner(null, { identity: false });

    try {
      withHydration(() => {
        const range = getServerRenderedHydrationScopeRange("scope-a");
        expect(range?.start.parentNode).toBe(root);
        expect(range?.end.parentNode).toBe(root);

        withServerRenderedHydrationScope("scope-a", scopeOwner, () => {
          expect(isHydrationClaimActive()).toBe(true);
          expect(claimHydrationElement()).toBe(scoped);
          expect(claimHydrationText()).toBe(scoped.firstChild);
        });

        // The scoped render consumed only its private queue.
        expect(claimHydrationElement()).toBe(rootNode);
        expect(claimHydrationText()).toBe(rootNode.firstChild);
      }, root);
    } finally {
      disposeOwner(scopeOwner);
    }

    expect(isHydrating()).toBe(false);
  });

  it("does not let a client-only scope consume root hydration nodes", () => {
    const root = document.createElement("main");
    root.innerHTML = "<button>Server button</button>";
    const button = root.firstElementChild!;
    const scopeOwner = createOwner(null, { identity: false });

    try {
      withHydration(() => {
        withServerRenderedHydrationScope("client-only", scopeOwner, () => {
          expect(isHydrationClaimActive()).toBe(false);
          expect(claimHydrationElement()).toBeUndefined();
        });

        expect(claimHydrationElement()).toBe(button);
        expect(claimHydrationText()).toBe(button.firstChild);
      }, root);
    } finally {
      disposeOwner(scopeOwner);
    }

    expect(isHydrating()).toBe(false);
  });

  it("can run root-only callbacks before pending lazy boundaries finish", () => {
    const root = document.createElement("main");
    root.innerHTML = "<!--l:pending--><em>Lazy</em><!--/l:pending--><span>Root</span>";
    const rootNode = root.querySelector("span")!;
    const frames: FrameRequestCallback[] = [];
    const rootReady = vi.fn();
    const allReady = vi.fn();

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    try {
      withHydration(() => {
        runAfterHydration(rootReady, false);
        runAfterHydration(allReady);

        expect(claimHydrationElement()).toBe(rootNode);
        expect(claimHydrationText()).toBe(rootNode.firstChild);
      }, root);

      expect(isHydrating(false)).toBe(false);
      expect(isHydrating()).toBe(true);
      expect(frames).toHaveLength(1);

      frames.shift()!(0);
      expect(rootReady).toHaveBeenCalledOnce();
      expect(allReady).not.toHaveBeenCalled();

      withServerRenderedLazy("pending", () => {
        const lazyNode = claimHydrationElement();
        expect(lazyNode?.localName).toBe("em");
        expect(claimHydrationText()).toBe(lazyNode?.firstChild);
        finishServerRenderedLazy("pending");
      });

      expect(frames).toHaveLength(1);
      frames.shift()!(0);
      expect(allReady).toHaveBeenCalledOnce();
      expect(isHydrating()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("uses the nearest lazy hydration range while preserving ancestor Provider context", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--vynn:scope:start:outer-->" +
      "<!--l:lazy--><p>Lazy content</p><!--/l:lazy-->" +
      "<!--vynn:scope:end:outer--><b>Root content</b>";

    const lazyElement = root.querySelector("p")!;
    const rootElement = root.querySelector("b")!;
    const [Provider, useContext] = createContext<string>();
    const scopeOwner = createOwner(null, { identity: false });

    try {
      withHydration(() => {
        withServerRenderedHydrationScope("outer", scopeOwner, () => {
          const renderedProvider = Provider({ value: "provided", children: null });
          const providerSlot = Array.isArray(renderedProvider)
            ? renderedProvider.find((child) => typeof child === "function")
            : undefined;
          if (typeof providerSlot !== "function") {
            throw new Error("Expected the Provider render slot to be present.");
          }

          const providerOwner = getRenderSlotMetadata(providerSlot)?.owner;
          if (!providerOwner) {
            throw new Error("Expected the Provider render slot to capture its Owner.");
          }

          runWithOwner(providerOwner, () => {
            withServerRenderedLazy("lazy", () => {
              expect(useContext()).toBe("provided");
              expect(isHydrationClaimActive()).toBe(true);
              expect(claimHydrationElement()).toBe(lazyElement);
              expect(claimHydrationText()).toBe(lazyElement.firstChild);
              finishServerRenderedLazy("lazy");
            });
          });
        });

        // The nested scope and lazy range must not consume root hydration nodes.
        expect(claimHydrationElement()).toBe(rootElement);
        expect(claimHydrationText()).toBe(rootElement.firstChild);
      }, root);
    } finally {
      disposeOwner(scopeOwner);
    }

    expect(isHydrating()).toBe(false);
  });

  it("abandons an unresolved lazy hydration range when its component unmounts", async () => {
    const root = document.createElement("main");
    // Provider adds a transparent context scope, not a component identity.
    // The lazy boundary therefore reserves the first root identity slot.
    const lazyID = appendOwnerIdentityID("0", 0);
    root.innerHTML = `<!--l:${lazyID}-->Server content<!--/l:${lazyID}-->`;

    const [Provider, useContext] = createContext<string>();
    const Consumer = $cmpnt(() => $text(useContext()));
    let resolveModule!: (module: { default: typeof Consumer }) => void;
    const modulePromise = new Promise<{ default: typeof Consumer }>((resolve) => {
      resolveModule = resolve;
    });
    const LazyConsumer = lazy(() => modulePromise);
    const props: { value: string; children: JSX.Element } = {
      value: "provided",
      get children() {
        return LazyConsumer();
      },
    };

    const unmount = hydrateToDOM(() => Provider(props), root);

    expect(isHydrating()).toBe(true);
    unmount();
    expect(isHydrating()).toBe(false);

    resolveModule({ default: Consumer });
    await modulePromise;
    await Promise.resolve();
    expect(root.textContent).toBe("");
    expect(isHydrating()).toBe(false);
  });

  it("hydrates a lazy component with context inherited from its Provider", async () => {
    const root = document.createElement("main");
    // Provider adds a transparent context scope, not a component identity.
    // The lazy boundary therefore reserves the first root identity slot.
    const lazyID = appendOwnerIdentityID("0", 0);
    root.innerHTML = `<!--l:${lazyID}-->Provided<!--/l:${lazyID}-->`;

    const [Provider, useContext] = createContext<string>();
    const Consumer = $cmpnt(() => $text(useContext()));

    let resolveModule!: (module: { default: typeof Consumer }) => void;
    const modulePromise = new Promise<{ default: typeof Consumer }>((resolve) => {
      resolveModule = resolve;
    });
    const LazyConsumer = lazy(() => modulePromise);
    const providerProps: {
      value: string;
      children: JSX.Element;
    } = {
      value: "Provided",
      get children() {
        return LazyConsumer();
      },
    };

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(() => Provider(providerProps), root);

    expect(root.textContent).toBe("Provided");
    expect(warn).not.toHaveBeenCalled();

    resolveModule({ default: Consumer });
    await modulePromise;
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(root.textContent).toBe("Provided");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(root.textContent).toBe("");
    warn.mockRestore();
  });

});
