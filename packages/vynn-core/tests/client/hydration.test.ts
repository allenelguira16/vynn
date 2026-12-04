// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { runAfterHydration, withHydration } from "../../src/client/hydration";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../../src/life-cycle/owner";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $text } from "../../src/render/$text";

describe("client/hydration.ts", () => {
  it("reuses and synchronizes a server-rendered text node", () => {
    const root = document.createElement("div");
    const serverText = document.createTextNode("server text");
    root.appendChild(serverText);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => $text("client text"), root);

    expect(root.firstChild).toBe(serverText);
    expect(serverText.data).toBe("client text");
    expect(warn).toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("disposes the partial owner when initial hydration throws", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>Server-rendered content</span>";
    const cleanup = vi.fn();
    const failure = new Error("component initialization failed");

    expect(() =>
      hydrateToDOM(() => {
        onDestroy(cleanup);
        throw failure;
      }, root),
    ).toThrow(failure);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(root.innerHTML).toBe("<span>Server-rendered content</span>");
  });

  it("discards unclaimed hydration nodes when the hydration callback throws", () => {
    const root = document.createElement("main");
    root.innerHTML = "<span>Unclaimed server content</span>";
    const failure = new Error("hydration failed");

    expect(() => withHydration(() => {
      throw failure;
    }, root)).toThrow(failure);

    const owner = createOwner(null);
    const callback = vi.fn();

    try {
      runWithOwner(owner, () => runAfterHydration(callback));
      expect(callback).toHaveBeenCalledOnce();
    } finally {
      disposeOwner(owner);
    }
  });

});


describe("after hydration task lifecycle", () => {
  it("runs callbacks immediately when no hydration work remains", () => {
    const owner = createOwner(null);
    const observedOwners: Array<ReturnType<typeof getOwner>> = [];
    const callback = vi.fn(() => observedOwners.push(getOwner()));

    try {
      runWithOwner(owner, () => runAfterHydration(callback));

      expect(callback).toHaveBeenCalledOnce();
      expect(observedOwners[0]).toBe(owner);
    } finally {
      disposeOwner(owner);
    }
  });

  it("drops callbacks owned by components disposed before hydration completes", () => {
    const frames: FrameRequestCallback[] = [];
    const callback = vi.fn();
    const owner = createOwner(null);
    const root = document.createElement("main");

    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
      frames.push(frame);
      return frames.length;
    });

    try {
      runWithOwner(owner, () => {
        withHydration(() => {
          runAfterHydration(callback);
        }, root);
      });

      expect(frames).toHaveLength(1);
      disposeOwner(owner);
      frames.shift()!(0);

      expect(callback).not.toHaveBeenCalled();
      expect(frames).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      if (!owner.disposed) disposeOwner(owner);
    }
  });

  it("ignores scheduled frames invalidated by a failed hydration pass", () => {
    const frames: FrameRequestCallback[] = [];
    const staleCallback = vi.fn();
    const freshCallback = vi.fn();
    const owner = createOwner(null);
    const root = document.createElement("main");

    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
      frames.push(frame);
      return frames.length;
    });

    try {
      runWithOwner(owner, () => {
        withHydration(() => {
          runAfterHydration(staleCallback);
        }, root);
      });

      expect(frames).toHaveLength(1);

      const failure = new Error("nested hydration failed");
      expect(() => withHydration(() => {
        throw failure;
      }, root)).toThrow(failure);

      frames.shift()!(0);
      expect(staleCallback).not.toHaveBeenCalled();

      runWithOwner(owner, () => runAfterHydration(freshCallback));
      expect(freshCallback).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      if (!owner.disposed) disposeOwner(owner);
    }
  });

  it("forwards callback failures to the microtask queue", () => {
    const frames: FrameRequestCallback[] = [];
    const queuedMicrotasks: Array<() => void> = [];
    const failure = new Error("after hydration callback failed");
    const root = document.createElement("main");

    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
      frames.push(frame);
      return frames.length;
    });
    vi.stubGlobal("queueMicrotask", (callback: () => void) => {
      queuedMicrotasks.push(callback);
    });

    try {
      withHydration(() => {
        runAfterHydration(() => {
          throw failure;
        });
      }, root);

      expect(frames).toHaveLength(1);
      frames.shift()!(0);

      expect(queuedMicrotasks).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
