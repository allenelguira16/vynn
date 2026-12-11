// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $insert } from "../../src/render/$insert";
import { $state } from "../../src/reactivity/state";

describe("render accessor lifecycle and insertion", () => {
  it("updates an accessor through its parent without adding boundary markers", () => {
    const container = document.createElement("div");
    const value = $state("Before");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => value.value);
      return root;
    }, container);

    const text = root.firstChild;
    expect(root.childNodes).toHaveLength(1);
    expect(root.textContent).toBe("Before");

    value.value = "After";

    expect(root.childNodes).toHaveLength(1);
    expect(root.textContent).toBe("After");
    expect(root.firstChild).toBe(text);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("disposes component Owners when the parent replaces accessor output", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const destroyed: string[] = [];
    const Child = $cmpnt(() => {
      onDestroy(() => destroyed.push("child"));
      return document.createElement("span");
    });
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(
        root,
        () => visible.value
          ? Child()
          : document.createTextNode("Hidden content"),
      );
      return root;
    }, container);

    expect(root.querySelector("span")).not.toBeNull();
    expect(destroyed).toEqual([]);

    visible.value = false;

    expect(root.querySelector("span")).toBeNull();
    expect(root.textContent).toBe("Hidden content");
    expect(destroyed).toEqual(["child"]);

    unmount();
    expect(root.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["child"]);
  });

  it("tracks accessor changes before the root is committed", () => {
    const container = document.createElement("div");
    const value = $state("Initial");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => value.value);
      value.value = "Latest";
      return root;
    }, container);

    expect(root.textContent).toBe("Latest");
    expect(root.childNodes).toHaveLength(1);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });
});
