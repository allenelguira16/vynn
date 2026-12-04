// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ERROR_BOUNDARY_DATA_SSR_KEY } from "../../src/const";
import { Catch } from "../../src/components/catch";
import { renderToDOM } from "../../src/client/render-to-dom";
import { $state } from "../../src/reactivity/state";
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

      return Catch({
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

    const unmount = renderToDOM(() => Catch({
      children: (() => {
        throw new Error("no fallback");
      }) as unknown as JSX.Element,
    }), container);

    expect(container.textContent).toBe("");
    unmount();
  });



  it("bubbles a failing fallback to the parent error boundary", () => {
    const container = document.createElement("div");

    const unmount = renderToDOM(() => Catch({
      fallback: error => document.createTextNode(`Parent fallback: ${error.message}`),
      children: (() => Catch({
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

  it("restores a serialized SSR fallback during client hydration", () => {
    const container = document.createElement("div");
    const hydrationData = window as unknown as Record<string, unknown>;
    hydrationData[ERROR_BOUNDARY_DATA_SSR_KEY] = [{
      status: "fallback",
      name: "Error",
      message: "SSR child failed",
    }];

    try {
      const unmount = renderToDOM(() => Catch({
        children: "Client child",
        fallback: error => document.createTextNode(`Hydrated fallback: ${error.message}`),
      }), container);

      expect(container.textContent).toBe("Hydrated fallback: SSR child failed");
      unmount();
    } finally {
      delete hydrationData[ERROR_BOUNDARY_DATA_SSR_KEY];
    }
  });
});
