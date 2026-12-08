/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import type { JSX } from "../src/types/jsx";
import { Await } from "../src/components/await";
import { Catch } from "../src/components/catch";
import { lazy } from "../src/components/lazy";
import { Portal } from "../src/components/portal";
import { renderToDOM } from "../src/client/render-to-dom";
import { $cmpnt } from "../src/render/component";
import { $computed } from "../src/reactivity/computed";

describe("async and boundary components", () => {
  it("shows an Await fallback until its child resource settles", async () => {
    let finish!: (value: string) => void;
    const resource = $computed(() => new Promise<string>(resolvePromise => {
      finish = resolvePromise;
    }));

    const App = $cmpnt(() => Await({
      fallback: document.createTextNode("loading"),
      children: (() => document.createTextNode(resource.value)) as unknown as JSX.Element
    }));

    const target = document.createElement("main");
    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("loading");

    finish("ready");
    await Promise.resolve();
    await Promise.resolve();

    expect(target.textContent).toBe("ready");
    dispose();
  });

  it("renders a Catch fallback for a synchronous child error and supports reset", () => {
    const target = document.createElement("main");
    let shouldThrow = true;

    const App = $cmpnt(() => Catch({
      fallback: (error, reset) => {
        const button = document.createElement("button");
        button.textContent = error.message;
        button.addEventListener("click", () => {
          shouldThrow = false;
          reset();
        });
        return button;
      },
      children: (() => {
        if (shouldThrow) throw new Error("failed");
        return document.createTextNode("recovered");
      }) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("failed");

    target.querySelector("button")!.click();
    expect(target.textContent).toBe("recovered");

    dispose();
  });

  it("loads a lazy component once and renders it through Await", async () => {
    let loads = 0;
    const Lazy = lazy(async () => {
      loads++;
      await Promise.resolve();
      return {
        default: $cmpnt(() => document.createTextNode("lazy ready"))
      };
    });

    const App = $cmpnt(() => Await({
      fallback: document.createTextNode("loading"),
      children: Lazy() as unknown as JSX.Element
    }));

    const target = document.createElement("main");
    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("loading");

    await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 0));

    expect(target.textContent).toBe("lazy ready");
    expect(loads).toBe(1);

    dispose();
  });

  it("mounts Portal content externally and removes it on disposal", () => {
    const target = document.createElement("main");
    const portalTarget = document.createElement("aside");

    const App = $cmpnt(() => {
      Portal({
        mount: portalTarget,
        children: document.createElement("strong")
      });
      return document.createTextNode("root");
    });

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("root");
    expect(portalTarget.querySelector("strong")).not.toBeNull();

    dispose();

    expect(portalTarget.childNodes).toHaveLength(0);
  });
});
