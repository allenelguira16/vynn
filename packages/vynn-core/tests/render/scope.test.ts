// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { renderToDOM } from "../../src/client/render-to-dom";
import { isHydrating } from "../../src/client/hydration";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $scope } from "../../src/render/$scope";

describe("render/$scope.ts", () => {
  it("disposes scoped descendants when the scope's DOM range is unmounted", () => {
    const container = document.createElement("main");
    const onDispose = vi.fn();

    const unmount = renderToDOM(
      () =>
        $scope(() => {
          onDestroy(onDispose);
          return document.createTextNode("Scoped content");
        }),
      container,
    );

    expect(container.textContent).toBe("Scoped content");

    unmount();

    expect(onDispose).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });

  it("resolves deferred children inside the scope Owner", () => {
    const container = document.createElement("main");
    const onDispose = vi.fn();

    const unmount = renderToDOM(
      () =>
        $scope(() => () => {
          onDestroy(onDispose);
          return document.createTextNode("Deferred scoped content");
        }),
      container,
    );

    expect(container.textContent).toBe("Deferred scoped content");

    unmount();

    expect(onDispose).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });

  it("discards an unfinished hydration scope when its range unmounts", () => {
    const container = document.createElement("main");
    container.innerHTML =
      "<!--vynn:scope:start:0.-->Server content<!--vynn:scope:end:0.-->";

    // Reuse the existing server node so this test isolates scope disposal
    // rather than testing a separate static-DOM mismatch/reconciliation path.
    const serverText = container.childNodes[1] as Text;
    const unmount = hydrateToDOM(
      () => $scope(() => serverText),
      container,
    );

    expect(isHydrating()).toBe(true);
    unmount();
    expect(isHydrating()).toBe(false);
    expect(container.childNodes).toHaveLength(0);
  });

  it("renders transparently when no owner is active", () => {
    const node = document.createTextNode("Unowned content");

    expect($scope(() => node)).toBe(node);
  });
});
