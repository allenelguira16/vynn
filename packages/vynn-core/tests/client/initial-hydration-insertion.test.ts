// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $child, $finishTemplate, $template } from "../../src/render/$template";
import { $insert } from "../../src/render/$insert";
import type { JSX } from "../../src/types/jsx";

describe("initial hydration insertion order", () => {
  it("inserts new nodes around existing hydrated nodes without moving them", () => {
    const container = document.createElement("main");
    container.innerHTML = "<div><span>Server</span><!--$v~slot--></div>";

    const serverRoot = container.firstElementChild!;
    const serverSpan = serverRoot.firstElementChild!;
    const before = document.createElement("b");
    before.textContent = "Before";
    const after = document.createElement("i");
    after.textContent = "After";
    const createLayout = $template<HTMLDivElement>(
      "<div><span>Server</span><!--$v~slot--></div>",
    );

    let layout!: HTMLDivElement;
    const unmount = hydrateToDOM(() => {
      layout = createLayout();
      const existing = $child(layout) as HTMLSpanElement;
      $insert(
        layout,
        () => [before, existing, after] as unknown as JSX.Element,
        "slot",
      );
      $finishTemplate(layout);
      return layout;
    }, container);

    expect(layout).toBe(serverRoot);
    expect(layout.firstElementChild).toBe(before);
    expect(layout.children[1]).toBe(serverSpan);
    expect(layout.children[2]).toBe(after);
    expect(layout.textContent).toBe("BeforeServerAfter");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("uses the slot anchor when every initial child needs insertion", () => {
    const container = document.createElement("main");
    container.innerHTML = "<div><span>Server</span><!--$v~slot--></div>";

    const createLayout = $template<HTMLDivElement>(
      "<div><span>Server</span><!--$v~slot--></div>",
    );
    const inserted = document.createElement("strong");
    inserted.textContent = "Inserted";

    let layout!: HTMLDivElement;
    const unmount = hydrateToDOM(() => {
      layout = createLayout();
      $insert(layout, () => inserted as unknown as JSX.Element, "slot");
      $finishTemplate(layout);
      return layout;
    }, container);

    expect(layout.textContent).toBe("ServerInserted");
    expect(layout.lastElementChild).toBe(inserted);

    unmount();
  });
});


it("preserves server-rendered dynamic nodes while inserting client nodes around them", () => {
  const container = document.createElement("main");
  container.innerHTML =
    "<div><span>Static</span><em>Server dynamic</em><!--$v~slot--></div>";

  const serverRoot = container.firstElementChild!;
  const serverStatic = serverRoot.querySelector("span")!;
  const serverDynamic = serverRoot.querySelector("em")!;
  const before = document.createElement("b");
  before.textContent = "Before";
  const after = document.createElement("i");
  after.textContent = "After";
  const createLayout = $template<HTMLDivElement>(
    "<div><span>Static</span><!--$v~slot--></div>",
  );

  let layout!: HTMLDivElement;
  const unmount = hydrateToDOM(() => {
    layout = createLayout();
    $insert(
      layout,
      () => [before, serverDynamic, after] as unknown as JSX.Element,
      "slot",
    );
    $finishTemplate(layout);
    return layout;
  }, container);

  expect(layout).toBe(serverRoot);
  expect([...layout.childNodes]).toEqual([
    serverStatic,
    before,
    serverDynamic,
    after,
    layout.lastChild,
  ]);
  expect(layout.textContent).toBe("StaticBeforeServer dynamicAfter");

  unmount();
  expect(container.childNodes).toHaveLength(0);
});
