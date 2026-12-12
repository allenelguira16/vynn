// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { isHydrating } from "../../src/client/hydration";
import { Await } from "../../src/components/await";
import { lazy } from "../../src/components/lazy";
import type { JSX } from "../../src/types/jsx";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $text } from "../../src/render/$text";

describe("client/hydration.ts", () => {
  it("reuses and synchronizes a server-rendered text node", () => {
    const root = document.createElement("div");
    const serverText = document.createTextNode("server text");
    root.appendChild(serverText);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => $text("client text"), root);

    expect(root.firstChild).toBe(serverText);
    expect(serverText.data).toBe("client text");
    expect(warn).toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates a nested lazy range without dropping its content", async () => {
    const Test2 = lazy(() => Promise.resolve({
      default: () => "Test2 me sheet",
    }));

    const LazyImport = lazy(() => Promise.resolve({
      default: () => Await({
        children: (() => Test2()) as unknown as JSX.Element,
      }),
    }));

    const LazyTest = lazy(() => Promise.resolve({
      default: () => "Test me sheet",
    }));

    const App = () => [
      Await({
        fallback: "Loading LazyImport",
        children: (() => LazyImport()) as unknown as JSX.Element,
      }),
      Await({
        fallback: "Loading LazyTest",
        children: (() => LazyTest()) as unknown as JSX.Element,
      }),
    ] as JSX.Element;

    const root = document.createElement("div");
    root.innerHTML =
      "<!--l:0.--><!--l:0..-->Test2 me sheet<!--/l:0..--><!--/l:0.-->" +
      "<!--l:01-->Test me sheet<!--/l:01-->";

    const unmount = hydrateToDOM(App, root);

    try {
      for (let index = 0; index < 8; index++) {
        await Promise.resolve();
      }

      expect(root.textContent).toContain("Test2 me sheet");
      expect(root.textContent).toContain("Test me sheet");
    } finally {
      unmount();
    }
  });

  it("clears hydration queues when the initial pass throws", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>Server-rendered content</span>";
    const failure = new Error("component initialization failed");

    expect(() =>
      hydrateToDOM(() => {
        expect(isHydrating()).toBe(true);
        throw failure;
      }, root),
    ).toThrow(failure);

    expect(isHydrating()).toBe(false);
  });

  it("disposes the partial owner when initial hydration throws", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>Server-rendered content</span>";
    const cleanup = vi.fn();
    const failure = new Error("component initialization failed");

    expect(() =>
      hydrateToDOM(() => {
        onDestroy(cleanup);
        throw failure;
      }, root),
    ).toThrow(failure);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(root.innerHTML).toBe("<span>Server-rendered content</span>");
  });

});
