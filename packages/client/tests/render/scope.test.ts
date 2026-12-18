// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "@vynn/client";
import { createOwner, disposeOwner, onDestroy, runWithOwner } from "@vynn/reactivity";
import { $scope, withRenderHost } from "@vynn/render";
import { createDOMRenderHost } from "../../src/client/render-host";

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

  it("creates and removes scope anchors through the active render host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const container = host.nodes.createElement("main");
    const createText = vi.spyOn(host.nodes, "createText");
    const remove = vi.spyOn(host.nodes, "remove");

    let rendered: unknown;
    withRenderHost(owner, host, () => {
      runWithOwner(owner, () => {
        rendered = $scope(() => document.createTextNode("host scope"));
      });
    });

    expect(Array.isArray(rendered)).toBe(true);
    expect(createText).toHaveBeenCalled();

    for (const node of rendered as Node[]) {
      host.nodes.insertBefore(container, node, null);
    }

    expect(host.nodes.text(container)).toBe("host scope");
    disposeOwner(owner);
    expect(remove).toHaveBeenCalled();
    expect(host.nodes.firstChild(container)).toBe(null);

  });

  it("renders transparently when no owner is active", () => {
    const node = document.createTextNode("Unowned content");

    expect($scope(() => node)).toBe(node);
  });
});
