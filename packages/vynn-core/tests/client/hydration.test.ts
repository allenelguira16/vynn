// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $text } from "../../src/render/$text";
import { $if } from "../../src/render/$if";
import { $template } from "../../src/render/$template";
import { $state } from "../../src/reactivity/state";

describe("client/hydration.ts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });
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

  it("hydrates a conditional application root inside document.body", () => {
    document.head.replaceChildren();
    document.body.innerHTML = "<div>Client content</div>";

    const serverRoot = document.body.firstElementChild;
    const visible = $state(true);
    const createRoot = $template<HTMLDivElement>("<div>Client content</div>");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => $if(() => visible.value, () => createRoot()),
      document,
    );

    expect(document.body.firstElementChild).toBe(serverRoot);
    expect(serverRoot?.textContent).toBe("Client content");
    expect(warn).not.toHaveBeenCalled();

    visible.value = false;
    expect(document.body.textContent).toBe("");

    unmount();
    expect(document.body.childNodes).toHaveLength(0);
    warn.mockRestore();
  });

  it("recovers when a document body root has an incompatible server tag", () => {
    document.head.replaceChildren();
    document.body.innerHTML = "<article>Client content</article>";

    const visible = $state(true);
    const createRoot = $template<HTMLDivElement>("<div>Client content</div>");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => $if(() => visible.value, () => createRoot()),
      document,
    );

    expect(document.body.firstElementChild?.localName).toBe("div");
    expect(document.body.textContent).toBe("Client content");
    expect(warn).toHaveBeenCalledOnce();

    unmount();
    expect(document.body.childNodes).toHaveLength(0);
    warn.mockRestore();
  });

});
