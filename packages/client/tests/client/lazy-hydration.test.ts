// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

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
import {
  createOwner,
  createStateValue,
  disposeOwner,
  NotReadyError,
  runWithOwner,
  $renderEffect,
} from "@vynn/reactivity";
import { onMount } from "@vynn/reactivity";
import { $mount } from "@vynn/render";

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

  it("prefers a nested lazy boundary over its ancestor compiler hydration scope", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--vynn:scope:start:parent-->" +
      "<!--l:child--><button>Nested lazy</button><!--/l:child-->" +
      "<!--vynn:scope:end:parent-->";
    const nestedElement = root.querySelector("button")!;
    const nestedText = nestedElement.firstChild;
    const owner = createOwner(null, { identity: false });

    try {
      withHydration(() => {
        withServerRenderedHydrationScope("parent", owner, () => {
          withServerRenderedLazy("child", () => {
            expect(isHydrationClaimActive()).toBe(true);
            expect(claimHydrationElement()).toBe(nestedElement);
            expect(claimHydrationText()).toBe(nestedText);
            finishServerRenderedLazy("child");
          });
        });
      }, root);

      expect(isHydrating()).toBe(false);
    } finally {
      disposeOwner(owner);
    }
  });

  it("keeps nested lazy claims isolated from the enclosing lazy range", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--l:outer--><p>Outer before</p>" +
      "<!--l:inner--><button>Inner</button><!--/l:inner-->" +
      "<footer>Outer after</footer><!--/l:outer-->";
    const outerBefore = root.querySelector("p")!;
    const inner = root.querySelector("button")!;
    const outerAfter = root.querySelector("footer")!;
    const owner = createOwner(null);
    const frames: FrameRequestCallback[] = [];

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    try {
      withHydration(() => {
        runWithOwner(owner, () => {
          withServerRenderedLazy("outer", () => {
            expect(claimHydrationElement()).toBe(outerBefore);
            expect(claimHydrationText()?.data).toBe("Outer before");

            withServerRenderedLazy("inner", () => {
              expect(claimHydrationElement()).toBe(inner);
              expect(claimHydrationText()?.data).toBe("Inner");
              finishServerRenderedLazy("inner");
            });

            expect(claimHydrationElement()).toBe(outerAfter);
            expect(claimHydrationText()?.data).toBe("Outer after");
            finishServerRenderedLazy("outer");
          });
        });
      }, root);

      expect(isHydrating()).toBe(false);
    } finally {
      disposeOwner(owner);
      vi.unstubAllGlobals();
    }
  });

  it("disposes lazy hydration owners with their parent render scope", () => {
    const parentOwner = createOwner(null);
    let nestedOwner: ReturnType<typeof createOwner> | undefined;

    runWithOwner(parentOwner, () => {
      withServerRenderedLazy("owned-lazy-boundary", () => {
        nestedOwner = createOwner();
        finishServerRenderedLazy("owned-lazy-boundary");
      });
    });

    expect(nestedOwner?.disposed).toBe(false);
    disposeOwner(parentOwner);
    expect(nestedOwner?.disposed).toBe(true);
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

  it("runs root component mounts without waiting for unrelated hydration scopes", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--vynn:scope:start:unrelated--><i>Scoped</i><!--vynn:scope:end:unrelated-->" +
      "<span>Unclaimed root node</span>";
    const frames: FrameRequestCallback[] = [];
    const ready = vi.fn();
    const owner = createOwner(null);
    const Root = () => {
      onMount(ready);
      return null;
    };

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    try {
      withHydration(() => {
        runWithOwner(owner, () => $mount(Root));
      }, root);

      // The root still has unclaimed nodes and an unrelated compiler scope.
      expect(isHydrating(false)).toBe(true);
      expect(frames).toHaveLength(1);

      frames.shift()!(0);
      expect(ready).toHaveBeenCalledOnce();
    } finally {
      disposeOwner(owner);
      vi.unstubAllGlobals();
    }
  });

  it("waits for the component's own compiler hydration scope before mounting", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--vynn:scope:start:component--><i>Scoped component</i>" +
      "<!--vynn:scope:end:component-->";
    const scopedElement = root.querySelector("i")!;
    const scopedText = scopedElement.firstChild;
    const frames: FrameRequestCallback[] = [];
    const ready = vi.fn();
    const owner = createOwner(null, { identity: false });
    const Component = () => {
      onMount(ready);
      return null;
    };

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    try {
      withHydration(() => {
        withServerRenderedHydrationScope("component", owner, () => $mount(Component));
      }, root);

      expect(frames).toHaveLength(1);
      frames.shift()!(0);
      expect(ready).not.toHaveBeenCalled();

      withServerRenderedHydrationScope("component", owner, () => {
        expect(claimHydrationElement()).toBe(scopedElement);
        expect(claimHydrationText()).toBe(scopedText);
      });

      expect(frames).toHaveLength(1);
      frames.shift()!(0);
      expect(ready).toHaveBeenCalledOnce();
    } finally {
      disposeOwner(owner);
      vi.unstubAllGlobals();
    }
  });

  it("runs callbacks after their own lazy boundary without waiting for unrelated boundaries", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--l:first--><p>First</p><!--/l:first-->" +
      "<!--l:second--><p>Second</p><!--/l:second-->" +
      "<span>Root</span>";

    const [firstNode, secondNode] = Array.from(root.querySelectorAll("p"));
    const rootNode = root.querySelector("span")!;
    const frames: FrameRequestCallback[] = [];
    const rootReady = vi.fn();
    const firstReady = vi.fn();
    const allReady = vi.fn();
    const owner = createOwner(null);
    const Root = () => {
      onMount(rootReady);
      return null;
    };
    const First = () => {
      onMount(firstReady);
      return null;
    };

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    try {
      withHydration(() => {
        runWithOwner(owner, () => $mount(Root));

        // The first component captures its own active lazy hydration scope.
        runWithOwner(owner, () => withServerRenderedLazy("first", () => $mount(First)));

        // This explicit global barrier still waits for every lazy boundary.
        runAfterHydration(allReady);

        expect(claimHydrationElement()).toBe(rootNode);
        expect(claimHydrationText()).toBe(rootNode.firstChild);
      }, root);

      expect(frames).toHaveLength(1);
      frames.shift()!(0);

      expect(rootReady).toHaveBeenCalledOnce();
      expect(firstReady).not.toHaveBeenCalled();
      expect(allReady).not.toHaveBeenCalled();

      runWithOwner(owner, () =>
        withServerRenderedLazy("first", () => {
          expect(claimHydrationElement()).toBe(firstNode);
          expect(claimHydrationText()).toBe(firstNode.firstChild);
          finishServerRenderedLazy("first");
        }),
      );

      expect(frames).toHaveLength(1);
      frames.shift()!(0);

      expect(firstReady).toHaveBeenCalledOnce();
      expect(allReady).not.toHaveBeenCalled();

      runWithOwner(owner, () =>
        withServerRenderedLazy("second", () => {
          expect(claimHydrationElement()).toBe(secondNode);
          expect(claimHydrationText()).toBe(secondNode.firstChild);
          finishServerRenderedLazy("second");
        }),
      );

      expect(frames).toHaveLength(1);
      frames.shift()!(0);

      expect(allReady).toHaveBeenCalledOnce();
      expect(isHydrating()).toBe(false);
    } finally {
      disposeOwner(owner);
      vi.unstubAllGlobals();
    }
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

  it("rolls back hydration claims when a render effect suspends and retries", () => {
    const root = document.createElement("main");
    root.innerHTML =
      "<!--l:retry--><p>First</p><p>Second</p><!--/l:retry-->";
    const [first, second] = Array.from(root.querySelectorAll("p"));
    const state = createStateValue(false);
    let claimed: Array<Element | Text | undefined> = [];

    withHydration(() => {
      withServerRenderedLazy("retry", () => {
        $renderEffect(() => {
          const firstElement = claimHydrationElement();
          const firstText = claimHydrationText();
          if (!state.value) throw new NotReadyError(Promise.resolve());

          claimed = [
            firstElement,
            firstText,
            claimHydrationElement(),
            claimHydrationText(),
          ];
        });
      });
    }, root);

    // The first attempt consumed claims before suspension, but it must leave
    // the boundary cursor untouched so the retry starts at the same nodes.
    expect(claimed).toEqual([]);

    state.value = true;

    expect(claimed).toEqual([
      first,
      first.firstChild,
      second,
      second.firstChild,
    ]);

    withServerRenderedLazy("retry", () => finishServerRenderedLazy("retry"));
    expect(isHydrating()).toBe(false);
  });
});
