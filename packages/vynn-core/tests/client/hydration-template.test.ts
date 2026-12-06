// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { renderToDOM } from "../../src/client/render-to-dom";
import { TEXT_SSR_SEPARATOR } from "../../src/const";
import { $state } from "../../src/reactivity/state";
import { $insert } from "../../src/render/$insert";
import { $finishTemplate, $template } from "../../src/render/$template";

describe("client template hydration", () => {
  it("reuses a matching server-rendered static template", () => {
    const root = document.createElement("main");
    root.innerHTML = '<div class="card"><span>Server content</span></div>';
    const serverCard = root.firstElementChild;
    const createCard = $template<HTMLDivElement>(
      '<div class="card"><span>Server content</span></div>',
    );

    const unmount = hydrateToDOM(createCard, root);

    expect(root.firstElementChild).toBe(serverCard);
    expect(root.textContent).toBe("Server content");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("replaces an incompatible server root with the client template", () => {
    const root = document.createElement("main");
    root.innerHTML = "<article><span>Server content</span></article>";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const createCard = $template<HTMLDivElement>(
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
    const createCard = $template<HTMLDivElement>(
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
    const createCard = $template<HTMLDivElement>(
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
    const createCard = $template<HTMLDivElement>(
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
    const createCard = $template<HTMLDivElement>("<div><span>Client only</span></div>");

    const unmount = renderToDOM(createCard, root);

    expect(root.firstElementChild?.localName).toBe("div");
    expect(root.textContent).toBe("Client only");

    unmount();
  });

  it("hydrates rootless static fragments without a wrapper element", () => {
    const root = document.createElement("main");
    root.innerHTML = "<span>Server one</span><span>Server two</span>";
    const first = root.firstChild;
    const second = root.lastChild;
    const createFragment = $template(
      "<span>Client one</span><span>Client two</span>",
      { fragment: true },
    );

    const unmount = hydrateToDOM(
      createFragment as unknown as () => import("../../src/types/jsx").JSX.Element,
      root,
    );

    expect(root.childNodes).toHaveLength(2);
    expect(root.firstChild).toBe(first);
    expect(root.lastChild).toBe(second);
    expect(root.textContent).toBe("Client oneClient two");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("renders a rootless static fragment directly into the target", () => {
    const root = document.createElement("main");
    const createFragment = $template(
      "<strong>First</strong><em>Second</em>",
      { fragment: true },
    );

    const unmount = renderToDOM(
      createFragment as unknown as () => import("../../src/types/jsx").JSX.Element,
      root,
    );

    expect(root.children).toHaveLength(2);
    expect(root.children[0]?.localName).toBe("strong");
    expect(root.children[1]?.localName).toBe("em");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates dynamic rootless fragments as one range without a wrapper", () => {
    const root = document.createElement("main");
    root.innerHTML = "<dt>Server name</dt><dd><!--$v0--></dd>";
    const first = root.firstChild;
    const second = root.lastChild;
    const createFragment = $template(
      "<dt>Client name</dt><dd><!--$v0--></dd>",
      { fragment: true, dynamic: true },
    );

    const unmount = hydrateToDOM(() => {
      const nodes = createFragment();
      $finishTemplate(nodes);
      return nodes as unknown as import("../../src/types/jsx").JSX.Element;
    }, root);

    expect(root.childNodes).toHaveLength(2);
    expect(root.firstChild).toBe(first);
    expect(root.lastChild).toBe(second);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates a root-level dynamic fragment slot and reuses its server nodes", () => {
    const root = document.createElement("main");
    root.innerHTML = `Name: <!--${TEXT_SSR_SEPARATOR}-->Server<!--$v0--><!--${TEXT_SSR_SEPARATOR}--> Hi`;
    const serverPrefix = root.firstChild;
    const serverValue = root.childNodes[2];
    const serverAnchor = root.childNodes[3];
    const serverSuffix = root.lastChild;
    const value = $state("Client");
    const unmount = hydrateToDOM(() => {
      const roots = $template("Name: <!--$v0--> Hi", { fragment: true, dynamic: true })();
      $insert(roots, () => value.value, "0");
      $finishTemplate(roots);
      return roots as unknown as import("../../src/types/jsx").JSX.Element;
    }, root);
    expect(root.textContent).toBe("Name: Client Hi");
    expect(root.firstChild).toBe(serverPrefix);
    expect(root.childNodes[1]).toBe(serverValue);
    expect(root.childNodes[2]).toBe(serverAnchor);
    expect(root.lastChild).toBe(serverSuffix);
    value.value = "Updated";
    expect(root.textContent).toBe("Name: Updated Hi");
    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates empty-text fragment roots as actual Text nodes", () => {
    const root = document.createElement("main");
    root.innerHTML = "Name: <!--$0--> Hi";
    const serverStart = root.firstChild;
    const serverEnd = root.lastChild;
    const createFragment = $template("Name: <!--$0--> Hi", { fragment: true });

    const unmount = hydrateToDOM(
      createFragment as unknown as () => import("../../src/types/jsx").JSX.Element,
      root,
    );

    expect(root.childNodes).toHaveLength(3);
    expect(root.firstChild).toBe(serverStart);
    expect(root.lastChild).toBe(serverEnd);
    expect(Array.from(root.childNodes).every((node) => node.nodeType === Node.TEXT_NODE)).toBe(true);
    expect(root.textContent).toBe("Name:  Hi");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

});