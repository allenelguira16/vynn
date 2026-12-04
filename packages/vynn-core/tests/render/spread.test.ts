// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { getOwner } from "../../src/life-cycle/owner";
import { $spread } from "../../src/render/$spread";
import { createSSRNode } from "../../src/render/resolve-node";
import { $state } from "../../src/reactivity/state";

type SpreadProps = Record<string, unknown>;

describe("render/$spread.ts", () => {
  it("serializes SSR attributes and omits client-only spread props", () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", true);

    try {
      const element = createSSRNode("button");
      const click = vi.fn();
      const clickCapture = vi.fn();
      const doubleClick = vi.fn();
      const ref = vi.fn();

      $spread(element as unknown as Element, () => ({
        title: "Server button",
        className: "primary",
        hidden: true,
        "data-value": "42",
        key: "stable",
        children: "not rendered by spread",
        ref,
        onClick: click,
        onClickCapture: clickCapture,
        onDoubleClick: doubleClick,
      }));

      expect(element.attributes).toEqual({
        title: "Server button",
        class: "primary",
        hidden: "",
        "data-value": "42",
      });
      expect(element.children).toHaveLength(0);
      expect(element.innerHTML).toBeUndefined();
      expect(ref).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(clickCapture).not.toHaveBeenCalled();
      expect(doubleClick).not.toHaveBeenCalled();
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("treats a null SSR props result as an empty spread", () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", true);

    try {
      const element = createSSRNode("div");
      $spread(element as unknown as Element, () => null as unknown as SpreadProps);

      expect(element.attributes).toEqual({});
      expect(element.children).toHaveLength(0);
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("updates attributes, event handlers, and refs when spread props change", () => {
    const container = document.createElement("div");
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    const firstRef = { current: null as Element | null };
    const secondRef = { current: null as Element | null };
    const props = $state<SpreadProps>({
      title: "First",
      onClick: firstHandler,
      ref: firstRef,
    });
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $spread(button, () => props.value);
      return button;
    }, container);

    expect(button.title).toBe("First");
    expect(firstRef.current).toBe(button);

    button.click();
    expect(firstHandler).toHaveBeenCalledTimes(1);

    props.value = {
      title: "Second",
      onClick: secondHandler,
      ref: secondRef,
    };

    expect(button.title).toBe("Second");
    expect(firstRef.current).toBeNull();
    expect(secondRef.current).toBe(button);

    button.click();
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);

    props.value = { title: "Final" };

    expect(button.title).toBe("Final");
    expect(secondRef.current).toBeNull();

    button.click();
    expect(secondHandler).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("supports capture listeners and the double-click alias", () => {
    const container = document.createElement("div");
    const calls: string[] = [];
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      const root = document.createElement("div");
      button = document.createElement("button");
      root.addEventListener("click", () => calls.push("bubble"));
      $spread(button, () => ({
        onClickCapture: () => calls.push("capture"),
        onDoubleClick: () => calls.push("double"),
      }));
      root.append(button);
      return root;
    }, container);

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    button.dispatchEvent(new Event("dblclick", { bubbles: true }));

    expect(calls).toEqual(["capture", "bubble", "double"]);
    unmount();
  });

  it("removes listeners when a spread handler stops being a function", () => {
    const container = document.createElement("div");
    const handler = vi.fn();
    const props = $state<SpreadProps>({
      onClick: handler,
      title: "first",
    });
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $spread(button, () => props.value);
      return button;
    }, container);

    expect(button.title).toBe("first");

    button.click();
    expect(handler).toHaveBeenCalledOnce();

    props.value = { onClick: "disabled" };
    expect(button.title).toBe("");

    button.click();
    expect(handler).toHaveBeenCalledOnce();
    unmount();
  });

  it("calls function refs when assigned, replaced, and removed", () => {
    const container = document.createElement("div");
    const firstRef = vi.fn();
    const secondRef = vi.fn();
    const props = $state<SpreadProps>({ ref: firstRef });
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $spread(button, () => props.value);
      return button;
    }, container);

    expect(firstRef).toHaveBeenNthCalledWith(1, button);

    props.value = { ref: secondRef };
    expect(firstRef).toHaveBeenNthCalledWith(2, null);
    expect(secondRef).toHaveBeenNthCalledWith(1, button);

    props.value = {};
    expect(secondRef).toHaveBeenNthCalledWith(2, null);

    unmount();
  });

  it("evaluates function-valued props as reactive accessors", () => {
    const container = document.createElement("div");
    const title = $state("first");
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $spread(button, () => ({
        title: () => title.value,
        key: "stable-key",
        children: "not rendered",
      }));
      return button;
    }, container);

    expect(button.title).toBe("first");
    expect(button.textContent).toBe("");

    title.value = "second";
    expect(button.title).toBe("second");
    unmount();
  });

  it("clears function refs and event listeners when the owning render is disposed", () => {
    const container = document.createElement("div");
    const handler = vi.fn();
    const ref = vi.fn();
    let button!: HTMLButtonElement;
    const renderOwner: { current: ReturnType<typeof getOwner> } = { current: null };

    const unmount = renderToDOM(() => {
      renderOwner.current = getOwner();
      button = document.createElement("button");
      $spread(button, () => ({ onClick: handler, ref }));
      return button;
    }, container);

    expect(ref).toHaveBeenCalledWith(button);
    button.click();
    expect(handler).toHaveBeenCalledOnce();

    unmount();

    expect(ref).toHaveBeenLastCalledWith(null);
    button.click();
    expect(handler).toHaveBeenCalledOnce();
    expect(renderOwner.current?.disposed).toBe(true);
  });

  it("runs event handlers with the owner that created the spread", () => {
    const container = document.createElement("div");
    let observedOwner: ReturnType<typeof getOwner> = null;
    let creatingOwner: ReturnType<typeof getOwner> = null;
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      creatingOwner = getOwner();
      button = document.createElement("button");
      $spread(button, () => ({
        onClick: () => {
          observedOwner = getOwner();
        },
      }));
      return button;
    }, container);

    button.click();
    expect(observedOwner).toBe(creatingOwner);
    unmount();
  });

  it("clears attributes when the props accessor returns null", () => {
    const container = document.createElement("div");
    const props = $state<SpreadProps | null>({ title: "present" });
    let button!: HTMLButtonElement;

    const unmount = renderToDOM(() => {
      button = document.createElement("button");
      $spread(button, () => props.value as SpreadProps);
      return button;
    }, container);

    expect(button.title).toBe("present");

    props.value = null;
    expect(button.title).toBe("");
    unmount();
  });


  it("rejects inline event-handler attributes that are not Vynn event props", () => {
    const container = document.createElement("div");

    expect(() => renderToDOM(() => {
      const button = document.createElement("button");
      $spread(button, () => ({ onclick: "alert(1)" }));
      return button;
    }, container)).toThrow("Inline event-handler attributes are not supported");
  });

});
