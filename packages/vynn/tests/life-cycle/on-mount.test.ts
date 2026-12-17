// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { onMount } from "@vynn/reactivity/lifecycle";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";
import { $renderEffect } from "@vynn/reactivity/internal/reactivity/effect";
import { $state } from "@vynn/reactivity/internal/reactivity/state";
import { $cmpnt } from "@vynn/render/internal/render/$cmpnt";
import { $staticTemplate } from "@vynn/render/internal/render/$template";
import { renderToDOM } from "@vynn/client";

describe("life-cycle/on-mount.ts", () => {
  it("runs after component evaluation and disposes its returned cleanup with the active scope", async () => {
    const calls: string[] = [];
    const owner = createOwner(null);
    const component = $cmpnt(() => {
      calls.push("render");

      onMount(() => {
        calls.push("mount");
        return () => calls.push("cleanup");
      });

      return document.createTextNode("component");
    });

    const rendered = runWithOwner(owner, component);

    expect(rendered).toBeInstanceOf(Text);
    expect(calls).toEqual(["render", "mount"]);

    disposeOwner(owner);
    expect(calls).toEqual(["render", "mount", "cleanup"]);
  });

  it("flushes mounts registered by an unwrapped root render function", () => {
    const host = document.createElement("div");
    let renderCompleted = false;
    let mountedAfterEvaluation = false;

    const App = () => {
      onMount(() => {
        mountedAfterEvaluation = renderCompleted;
      });

      const element = document.createElement("button");
      renderCompleted = true;
      return element;
    };

    const unmount = renderToDOM(App, host);

    expect(mountedAfterEvaluation).toBe(true);
    expect(host.querySelector("button")).not.toBeNull();

    unmount();
  });

  it("runs root onMount after hydrating server-rendered DOM", () => {
    const host = document.createElement("div");
    document.body.append(host);
    host.innerHTML = "<main><button>SSR</button></main>";
    const serverRoot = host.firstElementChild!;
    const frames: FrameRequestCallback[] = [];
    let connectedAtMount = false;

    const App = () => {
      onMount(() => {
        connectedAtMount = serverRoot.isConnected;
      });

      return $staticTemplate("<main><button>SSR</button></main>")();
    };

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    let unmount: (() => void) | undefined;

    try {
      unmount = hydrateToDOM(App, host);

      expect(host.firstElementChild).toBe(serverRoot);
      expect(connectedAtMount).toBe(false);
      expect(frames).toHaveLength(1);

      frames.shift()!(0);
      expect(connectedAtMount).toBe(true);
    } finally {
      unmount?.();
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("does not create an owner when invoking a component", () => {
    const owner = createOwner(null);
    let observedOwner: ReturnType<typeof getOwner> | undefined;

    const component = $cmpnt(() => {
      observedOwner = getOwner();
      return null;
    });

    runWithOwner(owner, component);
    expect(observedOwner).toBe(owner);
    disposeOwner(owner);
  });

  it("does not track reactive reads made by the component body", () => {
    const owner = createOwner(null);
    const count = $state(0);
    let executions = 0;

    const component = $cmpnt(() => {
      executions++;
      void count.value;
      return null;
    });

    runWithOwner(owner, () =>
      $renderEffect(() => {
        component();
      }),
    );
    expect(executions).toBe(1);
    count.value++;
    expect(executions).toBe(1);
    disposeOwner(owner);
  });

  it("requires an active owner scope", () => {
    expect(() => onMount(vi.fn())).toThrow(
      "onMount must be called within an active owner",
    );
  });
});
