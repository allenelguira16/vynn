/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { $state } from "../src/reactivity/state";

describe("DOM insertion", () => {
  it("updates a text node without replacing it", () => {
    const target = document.createElement("main");
    const count = $state(0);
    const dispose = renderToDOM(() => () => count.value, target);
    const text = target.firstChild;

    expect(target.textContent).toBe("0");

    count.value = 1;

    expect(target.textContent).toBe("1");
    expect(target.firstChild).toBe(text);

    dispose();
    expect(target.childNodes.length).toBe(0);
  });

  it("reconciles arrays and removes stale nodes", () => {
    const target = document.createElement("main");
    const first = document.createElement("p");
    const second = document.createElement("p");
    const visible = $state(true);

    const dispose = renderToDOM(() => () => visible.value ? [first, second] : [second], target);

    expect(Array.from(target.children)).toEqual([first, second]);

    visible.value = false;

    expect(Array.from(target.children)).toEqual([second]);

    dispose();
  });
});
