/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import type { JSX } from "../src/types/jsx";
import { Catch } from "../src/components/catch";
import { Await } from "../src/components/await";
import { renderToDOM } from "../src/client/render-to-dom";
import { $cmpnt } from "../src/render/component";
import { $renderEffect } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";
import { $computed } from "../src/reactivity/computed";

describe("owner-inherited error boundaries", () => {
  it("catches errors thrown by a descendant render effect after mount", () => {
    const target = document.createElement("main");
    const shouldThrow = $state(false);

    const Child = $cmpnt(() => {
      const node = document.createElement("span");
      $renderEffect(() => {
        if (shouldThrow.value) throw new Error("deferred failure");
        node.textContent = "child content";
      });
      return node;
    });

    const App = $cmpnt(() => Catch({
      fallback: (error, reset) => {
        const button = document.createElement("button");
        button.textContent = error.message;
        button.addEventListener("click", reset);
        return button;
      },
      children: (() => Child()) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("child content");

    shouldThrow.value = true;
    expect(target.textContent).toBe("deferred failure");

    shouldThrow.value = false;
    target.querySelector("button")!.click();

    expect(target.textContent).toBe("child content");
    dispose();
  });

  it("shows the Await fallback for pending reads inside descendant render effects", async () => {
    const target = document.createElement("main");
    const resource = $computed(async () => "resource ready");

    const Child = $cmpnt(() => {
      const node = document.createElement("span");
      $renderEffect(() => {
        node.textContent = resource.value;
      });
      return node;
    });

    const App = $cmpnt(() => Await({
      fallback: document.createTextNode("loading descendant"),
      children: (() => Child()) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("loading descendant");

    await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 0));

    expect(target.textContent).toBe("resource ready");
    dispose();
  });

  it("routes fallback errors to the parent boundary, not itself", () => {
    const target = document.createElement("main");

    const Inner = $cmpnt(() => Catch({
      fallback: () => {
        throw new Error("inner fallback failed");
      },
      children: (() => {
        throw new Error("inner child failed");
      }) as unknown as JSX.Element
    }));

    const App = $cmpnt(() => Catch({
      fallback: error => document.createTextNode("outer:" + error.message),
      children: (() => Inner()) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("outer:inner fallback failed");
    dispose();
  });
  it("evaluates nested child arrays and accessors in a Catch boundary", () => {
    const target = document.createElement("main");
    const App = $cmpnt(() => Catch({
      children: (() => [
        document.createTextNode("first"),
        [() => document.createTextNode("second"), [document.createTextNode("third")]]
      ]) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("firstsecondthird");
    dispose();
  });

  it("recreates the content and fallback owners after repeated reset cycles", () => {
    const target = document.createElement("main");
    const shouldThrow = $state(true);
    let fallbackCalls = 0;

    const App = $cmpnt(() => Catch({
      fallback: (error, reset) => {
        fallbackCalls++;
        const button = document.createElement("button");
        button.textContent = error.message;
        button.addEventListener("click", reset);
        return button;
      },
      children: (() => {
        if (shouldThrow.value) throw new Error("cycle failed");
        return document.createTextNode("cycle recovered");
      }) as unknown as JSX.Element
    }));

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("cycle failed");
    expect(fallbackCalls).toBe(1);

    shouldThrow.value = false;
    target.querySelector("button")!.click();
    expect(target.textContent).toBe("cycle recovered");

    shouldThrow.value = true;
    expect(target.textContent).toBe("cycle failed");
    expect(fallbackCalls).toBe(2);

    dispose();
  });

});
