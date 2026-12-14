// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $text } from "../../src/render/$text";
import { $if } from "../../src/render/$if";
import { $staticTemplate, $template } from "../../src/render/$template";
import { $state } from "../../src/reactivity/state";
import { $scope } from "../../src/render/$scope";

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

  it("claims static text around deferred accessors in hydration-scope order", () => {
    const root = document.createElement("div");
    const serverStart = document.createComment("vynn:scope:start:0.");
    const serverLabel = document.createTextNode("Name: ");
    const serverName = document.createTextNode("asd");
    const serverSuffix = document.createTextNode(" Hi ");
    const serverEnd = document.createComment("vynn:scope:end:0.");

    root.append(serverStart, serverLabel, serverName, serverSuffix, serverEnd);

    const name = $state("asd");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => $scope(() => [$text("Name: "), () => name.value, $text(" Hi ")]),
      root,
    );

    expect(root.textContent).toBe("Name: asd Hi ");
    expect(root.contains(serverLabel)).toBe(true);
    expect(root.contains(serverName)).toBe(true);
    expect(root.contains(serverSuffix)).toBe(true);
    expect(warn).not.toHaveBeenCalled();

    name.value = "updated";
    expect(root.textContent).toBe("Name: updated Hi ");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("claims mapped template text ahead of earlier deferred text bindings", () => {
    const root = document.createElement("div");
    root.innerHTML = "0<div>Count: </div>";

    const serverText = root.firstChild;
    const serverLabel = root.lastChild?.firstChild;
    const createLabel = $template<HTMLDivElement>("<div>Count: </div>");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => {
      // Evaluate the later template before the earlier text binding, while
      // returning the nodes in their original server-rendered order.
      const label = createLabel();
      const count = $text("0");
      return [count, label];
    }, root);

    expect(root.firstChild).toBe(serverText);
    expect(root.lastChild?.firstChild).toBe(serverLabel);
    expect(root.textContent).toBe("0Count: ");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates static template text without consuming earlier deferred text", () => {
    const root = document.createElement("div");
    root.innerHTML = '0<div>Hi</div>';

    const serverText = root.firstChild;
    const serverLabel = root.lastChild?.firstChild;
    const createLabel = $staticTemplate<HTMLDivElement>("<div>Hi</div>");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(() => {
      // Static template setup runs before the earlier sibling's text binding.
      const label = createLabel();
      const count = $text("0");
      return [count, label];
    }, root);

    expect(root.firstChild).toBe(serverText);
    expect(root.lastChild?.firstChild).toBe(serverLabel);
    expect(root.textContent).toBe("0Hi");
    expect(warn).not.toHaveBeenCalled();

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
