// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $attr } from "@vynn/render/internal/render/$attr";
import { $for } from "@vynn/render/internal/render/$for";
import { $if } from "@vynn/render/internal/render/$if";
import { $insert } from "@vynn/render/internal/render/$insert";
import { $on } from "@vynn/render/internal/render/$on";
import { $state } from "@vynn/reactivity/internal/reactivity/state";

describe("render/dom-rendering.ts", () => {
  it("updates reactive attributes when their source changes", () => {
    const container = document.createElement("div");
    const disabled = $state(false);
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $attr(button, "disabled", () => disabled.value);
      return button;
    }, container);

    expect(button.hasAttribute("disabled")).toBe(false);

    disabled.value = true;
    expect(button.hasAttribute("disabled")).toBe(true);

    disabled.value = false;
    expect(button.hasAttribute("disabled")).toBe(false);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("removes event listeners when the rendered owner is disposed", () => {
    const container = document.createElement("div");
    const onClick = vi.fn();
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $on(button, "click", onClick);
      return button;
    }, container);

    button.click();
    expect(onClick).toHaveBeenCalledTimes(1);

    unmount();
    button.click();

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("switches conditional branches when the condition changes", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => visible.value,
          () => document.createTextNode("visible"),
          () => document.createTextNode("hidden"),
        ),
      );
      return section;
    }, container);

    expect(section.textContent).toBe("visible");

    visible.value = false;
    expect(section.textContent).toBe("hidden");

    visible.value = true;
    expect(section.textContent).toBe("visible");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("preserves non-boolean falsy values in short-circuit branches", () => {
    const container = document.createElement("div");
    const value = $state<string | number | boolean>(0);
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => value.value,
          () => document.createTextNode("shown"),
        ),
      );
      return section;
    }, container);

    expect(section.textContent).toBe("0");

    value.value = false;
    expect(section.textContent).toBe("");

    value.value = 5;
    expect(section.textContent).toBe("shown");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reconciles list rows when the source array changes", () => {
    const container = document.createElement("div");
    const items = $state(["tea", "coffee"]);
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          item => document.createTextNode(item.value),
        ),
      );
      return list;
    }, container);

    expect(list.textContent).toBe("teacoffee");

    items.value = ["coffee", "water"];
    expect(list.textContent).toBe("coffeewater");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });
});
