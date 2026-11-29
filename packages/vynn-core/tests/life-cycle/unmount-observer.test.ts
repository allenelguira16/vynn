// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt, markParked, rootNodes, unmarkParked } from "../../src/render/$cmpnt";

async function flushMutationObserver(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  document.body.replaceChildren();
});

function componentWithCleanup(cleanup: () => void) {
  return $cmpnt(() => {
    onDestroy(cleanup);
    return document.createTextNode("Component");
  });
}

describe("component disposal after DOM removal", () => {
  it("disposes an owner when its component marker is removed externally", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    let cleanupCount = 0;
    const Component = componentWithCleanup(() => cleanupCount++);
    const unmount = renderToDOM(Component, host);
    const marker = host.lastChild!;

    expect(rootNodes.has(marker)).toBe(true);

    marker.parentNode!.removeChild(marker);
    await flushMutationObserver();

    expect(cleanupCount).toBe(1);
    unmount();
    expect(cleanupCount).toBe(1);
  });

  it("disposes nested components when an ancestor subtree is removed", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    let childCleanupCount = 0;
    const Child = $cmpnt(() => {
      onDestroy(() => childCleanupCount++);
      return document.createElement("span");
    });

    const Parent = $cmpnt(() => {
      const section = document.createElement("section");
      section.append(...(Child() as unknown as Node[]));
      return section;
    });

    const unmount = renderToDOM(Parent, host);
    const section = host.querySelector("section")!;
    const parentMarker = host.lastChild!;

    expect(rootNodes.has(parentMarker)).toBe(true);
    expect(section.querySelector("span")).not.toBeNull();

    section.remove();
    await flushMutationObserver();

    expect(childCleanupCount).toBe(1);
    expect(parentMarker.parentNode).toBe(host);

    unmount();
    expect(childCleanupCount).toBe(1);
  });

  it("keeps an owner alive when its marker is reinserted before disposal", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    let cleanupCount = 0;
    const Component = componentWithCleanup(() => cleanupCount++);
    const unmount = renderToDOM(Component, host);
    const marker = host.lastChild!;

    marker.parentNode!.removeChild(marker);
    host.append(marker);

    await flushMutationObserver();

    expect(cleanupCount).toBe(0);
    expect(rootNodes.get(marker)?.disposed).not.toBe(true);

    unmount();
    expect(cleanupCount).toBe(1);
  });

  it("does not dispose a parked component until it is removed again", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    let cleanupCount = 0;
    const Component = componentWithCleanup(() => cleanupCount++);
    const unmount = renderToDOM(Component, host);
    const marker = host.lastChild!;
    const owner = rootNodes.get(marker)!;

    markParked(marker);
    marker.parentNode!.removeChild(marker);
    await flushMutationObserver();

    expect(cleanupCount).toBe(0);
    expect(owner.disposed).not.toBe(true);

    host.append(marker);
    unmarkParked(marker);
    marker.parentNode!.removeChild(marker);
    await flushMutationObserver();

    expect(cleanupCount).toBe(1);

    unmount();
    expect(cleanupCount).toBe(1);
  });

  it("keeps the shared observer active until the final root is unmounted", async () => {
    const firstHost = document.createElement("div");
    const secondHost = document.createElement("div");
    document.body.append(firstHost, secondHost);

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

    const secondMarker = secondHost.lastChild!;
    secondMarker.parentNode!.removeChild(secondMarker);
    await flushMutationObserver();

    expect(secondCleanupCount).toBe(1);

    secondUnmount();
    expect(secondCleanupCount).toBe(1);
  });
});
