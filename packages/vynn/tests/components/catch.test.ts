// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { Catch } from "vynn";
import { renderToDOM } from "@vynn/client";
import { $state, onDestroy } from "@vynn/reactivity";
import { $mount } from "@vynn/render";
import type { JSX } from "../../src/types/jsx";

describe("components/catch.ts", () => {
  it("renders a fallback for a child error and recovers after reset", () => {
    const container = document.createElement("div");
    let shouldFail!: ReturnType<typeof $state<boolean>>;
    let reset!: () => void;

    const unmount = renderToDOM(() => {
      shouldFail = $state(true);

      const children = (() => {
        if (shouldFail.value) {
          throw new Error("Something went wrong");
        }

        return document.createTextNode("Recovered");
      }) as unknown as JSX.Element;

      return $mount(Catch, {
        children,
        fallback(error, resetView) {
          reset = resetView;
          return document.createTextNode(error.message);
        },
      });
    }, container);

    expect(container.textContent).toBe("Something went wrong");

    shouldFail.value = false;
    reset();

    expect(container.textContent).toBe("Recovered");

    unmount();
  });

  it("renders an empty branch when a child fails and no fallback is provided", () => {
    const container = document.createElement("div");

    const unmount = renderToDOM(() => $mount(Catch, {
      children: (() => {
        throw new Error("no fallback");
      }) as unknown as JSX.Element,
    }), container);

    expect(container.textContent).toBe("");
    unmount();
  });



  it("bubbles a failing fallback to the parent error boundary", () => {
    const container = document.createElement("div");

    const unmount = renderToDOM(() => $mount(Catch, {
      fallback: error => document.createTextNode(`Parent fallback: ${error.message}`),
      children: (() => $mount(Catch, {
        fallback: () => {
          throw new Error("Inner fallback failed");
        },
        children: (() => {
          throw new Error("Inner child failed");
        }) as unknown as JSX.Element,
      })) as unknown as JSX.Element,
    }), container);

    expect(container.textContent).toBe("Parent fallback: Inner fallback failed");

    unmount();
  });

  it("disposes the fallback subtree when Catch is unmounted while recovering", () => {
    const container = document.createElement("div");
    const cleanup = vi.fn();
    const Fallback = () => {
      onDestroy(cleanup);
      return document.createElement("strong");
    };

    const unmount = renderToDOM(
      () => $mount(Catch, {
        children: (() => {
          throw new Error("Child failed");
        }) as unknown as JSX.Element,
        fallback: () => $mount(Fallback),
      }),
      container,
    );

    expect(container.querySelector("strong")).not.toBeNull();
    expect(cleanup).not.toHaveBeenCalled();

    unmount();

    expect(cleanup).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });


});
