/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { $state } from "../src/reactivity/state";
import { $if } from "../src/render/flow";

describe("conditional rendering branches", () => {
  it("handles an omitted false branch and removes stale content", () => {
    const host = document.createElement("main");
    const visible = $state(false);
    const App = () => $if(
      () => visible.value,
      () => {
        const paragraph = document.createElement("p");
        paragraph.textContent = "visible";
        return paragraph;
      }
    );

    const dispose = renderToDOM(App, host);
    expect(host.textContent).toBe("");
    expect(host.querySelector("p")).toBeNull();

    visible.value = true;
    expect(host.textContent).toBe("visible");

    visible.value = false;
    expect(host.textContent).toBe("");
    expect(host.querySelector("p")).toBeNull();

    dispose();
  });

  it("keeps and reuses a branch when keepAlive is enabled", () => {
    const host = document.createElement("main");
    const visible = $state(true);
    let created = 0;
    let branch: HTMLParagraphElement | undefined;

    const App = () => $if(
      () => visible.value,
      () => {
        created++;
        branch = document.createElement("p");
        branch.textContent = "cached";
        return branch;
      },
      () => document.createTextNode("fallback"),
      { keepAlive: true }
    );

    const dispose = renderToDOM(App, host);
    expect(host.textContent).toBe("cached");
    const first = branch;

    visible.value = false;
    expect(host.textContent).toBe("fallback");

    visible.value = true;
    expect(host.textContent).toBe("cached");
    expect(branch).toBe(first);
    expect(created).toBe(1);

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });
});
