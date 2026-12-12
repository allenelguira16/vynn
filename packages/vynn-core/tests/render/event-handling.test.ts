// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $on } from "../../src/render/$on";

describe("render/$on.ts event handling", () => {
  it("runs capture listeners before descendant bubble listeners", () => {
    const container = document.createElement("div");
    const order: string[] = [];
    let parent!: HTMLDivElement;
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      parent = document.createElement("div");
      button = document.createElement("button");
      parent.append(button);

      $on(parent, "click", () => order.push("capture"), true);
      $on(button, "click", () => order.push("bubble"));

      return parent;
    }, container);

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(order).toEqual(["capture", "bubble"]);

    unmount();
  });

  it("restores the component owner while an event callback runs", () => {
    const container = document.createElement("div");
    const cleanup = vi.fn();
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $on(button, "click", () => onDestroy(cleanup));
      return button;
    }, container);

    button.click();
    expect(cleanup).not.toHaveBeenCalled();

    unmount();
    expect(cleanup).toHaveBeenCalledOnce();
  });


  it("ignores null event handlers", () => {
    const container = document.createElement("div");
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $on(button, "click", null);
      return button;
    }, container);

    expect(() => button.click()).not.toThrow();

    unmount();
  });

  it("rejects event listeners created without an owner", () => {
    const button = document.createElement("button");

    expect(() => $on(button, "click", () => undefined)).toThrow(
      "[vynn]: $on must be used inside an active owner scope",
    );
  });

  it("removes a listener when its owning component is unmounted", () => {
    const container = document.createElement("div");
    const handler = vi.fn();
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $on(button, "click", handler);
      return button;
    }, container);

    button.click();
    expect(handler).toHaveBeenCalledOnce();

    unmount();
    button.click();

    expect(handler).toHaveBeenCalledOnce();
  });

});
