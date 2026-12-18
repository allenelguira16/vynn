// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { $insert, resolveNode } from "@vynn/render";

describe("render child accessor edge cases", () => {
  it("updates a scalar accessor in place inside stable slot boundaries", () => {
    const container = document.createElement("div");
    const value = $state("Before");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => [() => value.value]);
      return root;
    }, container);

    const start = root.firstChild;
    const text = root.childNodes[1];
    const end = root.childNodes[2];
    expect(root.childNodes).toHaveLength(3);
    expect(root.textContent).toBe("Before");

    value.value = "After";

    expect(root.firstChild).toBe(start);
    expect(root.childNodes[1]).toBe(text);
    expect(root.childNodes[2]).toBe(end);
    expect(root.childNodes).toHaveLength(3);
    expect(root.textContent).toBe("After");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("disposes a nested child accessor when its containing child changes", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const nestedValue = $state("Nested content");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(
        root,
        () => visible.value
          ? [() => nestedValue.value]
          : document.createTextNode("Hidden content"),
      );
      return root;
    }, container);

    expect(root.textContent).toBe("Nested content");

    visible.value = false;

    expect(root.textContent).toBe("Hidden content");

    nestedValue.value = "Updated while detached";
    expect(root.textContent).toBe("Hidden content");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("invalidates an outdated initial structured-child commit", async () => {
    const initial = document.createElement("strong");
    const latest = document.createElement("strong");
    initial.textContent = "Initial";
    latest.textContent = "Latest";

    const showLatest = $state(false);
    const owner = createOwner(null, { identity: false });
    const root = document.createElement("main");

    const nodes = runWithOwner(owner, () =>
      resolveNode(() => [() => showLatest.value ? latest : initial]),
    );

    // The first and second accessor evaluations happen before their nodes
    // have a parent. The later commit must supersede the queued initial one.
    showLatest.value = true;
    root.append(...nodes);

    await Promise.resolve();

    expect(root.textContent).toBe("Latest");
    expect(root.querySelector("strong")).toBe(latest);
    expect(initial.parentNode).toBeNull();

    disposeOwner(owner);
    expect(root.childNodes).toHaveLength(0);
  });
});
