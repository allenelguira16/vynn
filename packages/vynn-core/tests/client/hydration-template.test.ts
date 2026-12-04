// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { renderToDOM } from "../../src/client/render-to-dom";
import {
  $staticFragmentTemplate,
  $staticTemplate,
} from "../../src/render/$template";

describe("client template hydration", () => {
  it("reuses a matching server-rendered static template", () => {
    const root = document.createElement("main");
    root.innerHTML = '<div class="card"><span>Server content</span></div>';
    const serverCard = root.firstElementChild;
    const createCard = $staticTemplate<HTMLDivElement>(
      '<div class="card"><span>Server content</span></div>',
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild).toBe(serverCard);
    expect(root.textContent).toBe("Server content");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("reuses static fragment roots and text nodes during hydration", () => {
    const root = document.createElement("main");
    root.innerHTML = 'Before <strong>Server</strong> after';
    const serverTextBefore = root.firstChild;
    const serverStrong = root.querySelector("strong");
    const serverTextAfter = root.lastChild;
    const createFragment = $staticFragmentTemplate(
      'Before <strong>Client</strong> after',
    );

    const unmount = hydrateToDOM(createFragment, root);

    expect(root.firstChild).toBe(serverTextBefore);
    expect(root.querySelector("strong")).toBe(serverStrong);
    expect(root.lastChild).toBe(serverTextAfter);
    expect(root.innerHTML).toBe("Before <strong>Client</strong> after");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("replaces an incompatible server root with the client template", () => {
    const root = document.createElement("main");
    root.innerHTML = "<article><span>Server content</span></article>";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const createCard = $staticTemplate<HTMLDivElement>(
      "<div><span>Client template</span></div>",
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild?.localName).toBe("div");
    expect(root.textContent).toBe("Client template");
    expect(warn).toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
    warn.mockRestore();
  });

  it("replaces the static root when a nested element is incompatible", () => {
    const root = document.createElement("main");
    root.innerHTML = "<div><article>Server content</article></div>";
    const serverRoot = root.firstElementChild;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const createCard = $staticTemplate<HTMLDivElement>(
      "<div><span>Client content</span><b>Client footer</b></div>",
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild).not.toBe(serverRoot);
    expect(root.firstElementChild?.innerHTML).toBe(
      "<span>Client content</span><b>Client footer</b>",
    );
    expect(warn).toHaveBeenCalled();

    unmount();
    warn.mockRestore();
  });

  it("replaces a static root when a nested server child is missing", () => {
    const root = document.createElement("main");
    root.innerHTML = "<div></div>";
    const serverRoot = root.firstElementChild;
    const createCard = $staticTemplate<HTMLDivElement>(
      "<div><span>Client child</span></div>",
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild).not.toBe(serverRoot);
    expect(root.firstElementChild?.querySelector("span")?.textContent).toBe("Client child");

    unmount();
  });

  it("claims an empty-text SSR marker while reusing static server nodes", () => {
    const root = document.createElement("main");
    root.innerHTML = "<div><span>Server text</span><!--$0--><b>After</b></div>";
    const serverRoot = root.firstElementChild;
    const serverSpan = root.querySelector("span");
    const createCard = $staticTemplate<HTMLDivElement>(
      "<div><span>Client text</span><!--$0--><b>After</b></div>",
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild).toBe(serverRoot);
    expect(root.querySelector("span")).toBe(serverSpan);
    expect(root.textContent).toBe("Client textAfter");
    expect(serverRoot?.childNodes[1]?.nodeType).toBe(Node.TEXT_NODE);

    unmount();
  });

  it("uses the client template when there is no server-rendered root to claim", () => {
    const root = document.createElement("main");
    const createCard = $staticTemplate<HTMLDivElement>("<div><span>Client only</span></div>");

    const unmount = renderToDOM(createCard, root);

    expect(root.firstElementChild?.localName).toBe("div");
    expect(root.textContent).toBe("Client only");

    unmount();
  });

});
