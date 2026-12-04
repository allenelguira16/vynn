// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $insert } from "../../src/render/$insert";
import { $finishTemplate, $template } from "../../src/render/$template";

describe("client dynamic template hydration edge cases", () => {
  it("replaces an incompatible server root while retaining compatible descendants", () => {
    const container = document.createElement("main");
    container.innerHTML = "<article><span>Server text</span><!--$v~slot--></article>";
    const serverSpan = container.querySelector("span");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const createLayout = $template<HTMLDivElement>(
      "<div><span>Client text</span><!--$v~slot--></div>",
    );

    let layout!: HTMLDivElement;
    const unmount = hydrateToDOM(() => {
      layout = createLayout();
      $insert(layout, () => "Dynamic content", "slot");
      $finishTemplate(layout);
      return layout;
    }, container);

    expect(container.firstElementChild).toBe(layout);
    expect(layout.localName).toBe("div");
    expect(layout.querySelector("span")).toBe(serverSpan);
    expect(layout.textContent).toBe("Client textDynamic content");
    expect(warn).toHaveBeenCalled();

    unmount();
    warn.mockRestore();
  });

  it("reports a missing dynamic anchor during template hydration", () => {
    const container = document.createElement("main");
    container.innerHTML = "<div></div>";
    const createLayout = $template<HTMLDivElement>("<div><!--$vslot--></div>");

    expect(() => hydrateToDOM(() => createLayout(), container)).toThrow(
      "Missing dynamic child anchor",
    );
  });
});


it("creates missing static child placeholders before dynamic slots", () => {
  const container = document.createElement("main");
  container.innerHTML = "<div><!--$v~slot--></div>";
  const serverRoot = container.firstElementChild!;
  const createLayout = $template<HTMLDivElement>(
    "<div><span>Client static</span><!--$v~slot--></div>",
  );

  let layout!: HTMLDivElement;
  const unmount = hydrateToDOM(() => {
    layout = createLayout();
    $insert(layout, () => "Client dynamic", "slot");
    $finishTemplate(layout);
    return layout;
  }, container);

  expect(layout).toBe(serverRoot);
  expect(layout.innerHTML).toBe("<span>Client static</span>Client dynamic<!--$v~slot-->");

  unmount();
});

it("replaces an incompatible nested static element during dynamic template hydration", () => {
  const container = document.createElement("main");
  container.innerHTML = "<div><article>Server child</article><!--$v~slot--></div>";
  const serverRoot = container.firstElementChild!;
  const createLayout = $template<HTMLDivElement>(
    "<div><span>Client child</span><!--$v~slot--></div>",
  );

  let layout!: HTMLDivElement;
  const unmount = hydrateToDOM(() => {
    layout = createLayout();
    $insert(layout, () => "Dynamic", "slot");
    $finishTemplate(layout);
    return layout;
  }, container);

  expect(layout).toBe(serverRoot);
  expect(layout.querySelector("article")).toBeNull();
  expect(layout.querySelector("span")?.textContent).toBe("Client child");
  expect(layout.textContent).toBe("Client childDynamic");

  unmount();
});

it("restores a detached static child to its template parent", () => {
  const container = document.createElement("main");
  container.innerHTML =
    "<div><section><span>Static child</span></section><!--$v~slot--></div>";
  const serverRoot = container.firstElementChild!;
  const section = serverRoot.querySelector("section")!;
  const serverChild = section.firstElementChild!;
  const createLayout = $template<HTMLDivElement>(
    "<div><section><span>Static child</span></section><!--$v~slot--></div>",
  );

  let layout!: HTMLDivElement;
  const unmount = hydrateToDOM(() => {
    layout = createLayout();
    section.removeChild(serverChild);
    $finishTemplate(layout);
    return layout;
  }, container);

  expect(layout).toBe(serverRoot);
  expect(layout.querySelector("section")?.firstElementChild).toBe(serverChild);
  expect(layout.textContent).toBe("Static child");

  unmount();
});


it("restores detached template siblings around surviving nodes", () => {
  const container = document.createElement("main");
  container.innerHTML =
    "<div><i>First</i><span>Middle</span><b>Last</b><!--$v~slot--></div>";
  const serverRoot = container.firstElementChild!;
  const first = serverRoot.querySelector("i")!;
  const middle = serverRoot.querySelector("span")!;
  const createLayout = $template<HTMLDivElement>(
    "<div><i>First</i><span>Middle</span><b>Last</b><!--$v~slot--></div>",
  );

  let layout!: HTMLDivElement;
  const unmount = hydrateToDOM(() => {
    layout = createLayout();
    first.remove();
    middle.remove();
    $finishTemplate(layout);
    return layout;
  }, container);

  expect(layout).toBe(serverRoot);
  expect([...layout.children].map(element => element.localName)).toEqual([
    "i",
    "span",
    "b",
  ]);
  expect(layout.textContent).toBe("FirstMiddleLast");

  unmount();
});
