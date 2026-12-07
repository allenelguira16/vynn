// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt } from "../../src/render/$cmpnt";

function componentWithCleanup(cleanup: () => void) {
  return $cmpnt(() => {
    onDestroy(cleanup);
    return document.createTextNode("Component");
  });
}

describe("owner-driven component disposal", () => {
  it("disposes nested component Owners synchronously when the root is unmounted", () => {
    const host = document.createElement("div");
    let parentCleanupCount = 0;
    let childCleanupCount = 0;

    const Child = $cmpnt(() => {
      onDestroy(() => childCleanupCount++);
      return document.createElement("span");
    });

    const Parent = $cmpnt(() => {
      onDestroy(() => parentCleanupCount++);
      const section = document.createElement("section");
      section.append(...(Child() as Node[]));
      return section;
    });

    const unmount = renderToDOM(Parent, host);

    expect(host.querySelector("section span")).not.toBeNull();
    expect(parentCleanupCount).toBe(0);
    expect(childCleanupCount).toBe(0);

    unmount();

    expect(parentCleanupCount).toBe(1);
    expect(childCleanupCount).toBe(1);
    expect(host.childNodes).toHaveLength(0);
  });

  it("does not dispose a component when its DOM is detached externally", () => {
    const host = document.createElement("div");
    let cleanupCount = 0;
    const Component = componentWithCleanup(() => cleanupCount++);

    document.body.append(host);
    const unmount = renderToDOM(Component, host);

    // Detaching the entire host from the document does not implicitly unmount it.
    host.remove();

    expect(cleanupCount).toBe(0);
    expect(host.childNodes.length).toBeGreaterThan(0);

    // The root Owner is the lifecycle boundary, not the DOM's connected state.
    unmount();

    expect(cleanupCount).toBe(1);
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps independently mounted roots isolated", () => {
    const firstHost = document.createElement("div");
    const secondHost = document.createElement("div");
    let firstCleanupCount = 0;
    let secondCleanupCount = 0;

    const firstUnmount = renderToDOM(
      componentWithCleanup(() => firstCleanupCount++),
      firstHost,
    );
    const secondUnmount = renderToDOM(
      componentWithCleanup(() => secondCleanupCount++),
      secondHost,
    );

    firstUnmount();

    expect(firstCleanupCount).toBe(1);
    expect(secondCleanupCount).toBe(0);

    secondUnmount();

    expect(firstCleanupCount).toBe(1);
    expect(secondCleanupCount).toBe(1);
  });
});
