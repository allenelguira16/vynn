// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import type { JSX } from "../../src/jsx-runtime";
import { $state } from "../../src/reactivity/state";
import { $finishTemplate, $template } from "../../src/render/$template";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $insert } from "../../src/render/$insert";

describe("client dynamic template hydration", () => {
  it("hydrates a standalone table row parsed in tbody context", () => {
    const container = document.createElement("tbody");
    container.innerHTML =
      "<tr><td>Server id<!--$v0--></td><td>Hi key-Server value<!--$v1--></td></tr>";

    const serverRow = container.firstElementChild as HTMLTableRowElement;
    const serverIdCell = serverRow.cells[0]!;
    const serverValueCell = serverRow.cells[1]!;
    const id = $state("Client id");
    const value = $state("Client value");
    const createRow = $template<HTMLTableRowElement>(
      "<tr><td><!--$v0--></td><td>Hi key-<!--$v1--></td></tr>",
    );

    let row!: HTMLTableRowElement;
    const unmount = hydrateToDOM(() => {
      row = createRow();
      $insert(row.cells[0]!, () => id.value, "0");
      $insert(row.cells[1]!, () => "Hi key-" + value.value, "1");
      $finishTemplate(row);
      return row;
    }, container);

    expect(row).toBe(serverRow);
    expect(row.cells[0]).toBe(serverIdCell);
    expect(row.cells[1]).toBe(serverValueCell);
    expect(serverIdCell.textContent).toBe("Client id");
    expect(serverValueCell.textContent).toBe("Hi key-Client value");

    id.value = "Updated id";
    value.value = "Updated value";
    expect(serverIdCell.textContent).toBe("Updated id");
    expect(serverValueCell.textContent).toBe("Hi key-Updated value");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reuses server nodes across multiple interleaved template slots", () => {
    const container = document.createElement("main");
    container.innerHTML =
      "<div>" +
      "<span>Before</span>First from server<!--$vfirst-->" +
      "<strong>Between</strong>Second from server<!--$v~second-->" +
      "<em>After</em>" +
      "</div>";

    const serverRoot = container.firstElementChild as HTMLDivElement;
    const serverSpan = serverRoot.querySelector("span")!;
    const serverStrong = serverRoot.querySelector("strong")!;
    const serverEm = serverRoot.querySelector("em")!;
    const serverFirstText = serverSpan.nextSibling as Text;
    const serverSecondText = serverStrong.nextSibling as Text;

    const firstLabel = $state("First from client");
    const secondLabel = $state("Second from client");
    const createLayout = $template<HTMLDivElement>(
      "<div><span>Before</span><!--$vfirst--><strong>Between</strong><!--$v~second--><em>After</em></div>",
    );

    let layout!: HTMLDivElement;

    const unmount = hydrateToDOM(() => {
      layout = createLayout();
      $insert(layout, () => firstLabel.value, "first");
      $insert(layout, () => secondLabel.value, "second");
      $finishTemplate(layout);
      return layout;
    }, container);

    expect(layout).toBe(serverRoot);
    expect(layout.querySelector("span")).toBe(serverSpan);
    expect(layout.querySelector("strong")).toBe(serverStrong);
    expect(layout.querySelector("em")).toBe(serverEm);
    expect(serverFirstText.data).toBe("First from client");
    expect(serverSecondText.data).toBe("Second from client");
    expect(serverFirstText.parentNode).toBe(layout);
    expect(serverSecondText.parentNode).toBe(layout);
    expect(layout.textContent).toBe(
      "BeforeFirst from clientBetweenSecond from clientAfter",
    );

    firstLabel.value = "First updated";
    secondLabel.value = "Second updated";

    expect(serverFirstText.data).toBe("First updated");
    expect(serverSecondText.data).toBe("Second updated");
    expect(layout.textContent).toBe(
      "BeforeFirst updatedBetweenSecond updatedAfter",
    );

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("hydrates static metadata inside the authored document tree", () => {
    document.head.replaceChildren();
    document.body.replaceChildren();

    document.head.innerHTML =
      '<link rel="stylesheet" href="/assets/app.css">' +
      '<script type="module" src="/@vite/client"></script>' +
      "<title>Server title</title>";
    document.body.innerHTML = "<main>Client body<!--$vbody--></main><!--$vchildren-->";

    const serverStylesheet = document.head.querySelector('link[rel="stylesheet"]')!;
    const viteClient = document.head.querySelector('script[src="/@vite/client"]')!;
    const serverTitle = document.head.querySelector("title")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const serverBody = document.body.querySelector("main")!;
    const titleText = $state("Client title");
    const bodyText = $state("Dynamic body");
    const createDocument = $template<HTMLHtmlElement>(
      '<html><head><title>Shell<!--$vslabel--><!--$vlabel--></title><meta name="description" content="Template description"><link rel="canonical" href="/template"></head><body><!--$vchildren--></body></html>',
    );
    const createAppTemplate = $template<HTMLElement>(
      "<main>Client body<!--$vbody--></main>",
    );

    let layout!: HTMLHtmlElement;
    const unmount = hydrateToDOM(() => {
      layout = createDocument();
      const title = layout.querySelector("title")!;
      const body = layout.querySelector("body")!;
      $insert(title, () => titleText.value, "label");
      $insert(body, () => {
        const main = createAppTemplate();
        $insert(main, () => bodyText.value, "body");
        $finishTemplate(main);
        return main;
      }, "children");
      $finishTemplate(layout);
      return layout;
    }, document);

    expect(layout).toBe(document.documentElement);
    expect(document.head.querySelector("title")).toBe(serverTitle);
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBe(serverStylesheet);
    expect(document.head.querySelector('script[src="/@vite/client"]')).toBe(viteClient);
    expect(warn).not.toHaveBeenCalled();
    expect(serverTitle.textContent).toBe("ShellClient title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Template description");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("/template");
    expect(document.body.querySelector("main")).toBe(serverBody);
    expect(serverBody.textContent).toBe("Client bodyDynamic body");

    bodyText.value = "Updated body";
    expect(serverBody.textContent).toBe("Client bodyUpdated body");

    unmount();
    warn.mockRestore();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });


  it("reuses title slot anchors that already exist in the server document", () => {
    document.head.replaceChildren();
    document.body.replaceChildren();

    const serverTitle = document.createElement("title");
    const startAnchor = document.createComment("$vslabel");
    const endAnchor = document.createComment("$vlabel");
    serverTitle.append(
      document.createTextNode("Shell"),
      startAnchor,
      document.createTextNode("Server"),
      endAnchor,
    );
    document.head.append(serverTitle);
    document.body.innerHTML = "<main>Server body</main>";

    const titleText = $state("Client");

    const createDocument = $template<HTMLHtmlElement>(
      '<html><head><title>Shell<!--$vslabel--><!--$vlabel--></title></head><body><main>Client body</main></body></html>',
    );

    let layout!: HTMLHtmlElement;
    const unmount = hydrateToDOM(() => {
      layout = createDocument();
      const title = layout.querySelector("title")!;
      $insert(title, () => titleText.value, "label");
      $finishTemplate(layout);
      return layout;
    }, document);

    expect(document.head.querySelector("title")).toBe(serverTitle);
    expect(serverTitle.childNodes[1]).toBe(startAnchor);
    expect(serverTitle.childNodes[3]).toBe(endAnchor);
    expect(serverTitle.textContent).toBe("ShellClient");

    unmount();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

  it("hydrates document metadata in authored head order", () => {
    document.head.replaceChildren();
    document.body.replaceChildren();

    document.head.innerHTML =
      '<meta charset="utf-8">' +
      '<meta name="description" content="server">' +
      '<meta property="og:title" content="server">' +
      '<meta http-equiv="refresh" content="30">' +
      '<meta content="unkeyed">' +
      '<link rel="canonical" href="/server">' +
      '<link href="/asset">';
    document.body.innerHTML = "<main>Server</main>";

    const existing = [...document.head.children];
    const createDocument = $template<HTMLHtmlElement>(
      '<html><head><meta charset="UTF-8"><meta name="description" content="client"><meta property="OG:TITLE" content="client"><meta http-equiv="REFRESH" content="60"><meta content="template"><link rel="CANONICAL" href="/server"><link href="/asset"></head><body><main>Client</main></body></html>',
    );

    let layout!: HTMLHtmlElement;
    const unmount = hydrateToDOM(() => {
      layout = createDocument();
      $finishTemplate(layout);
      return layout;
    }, document);

    expect([...document.head.children]).toHaveLength(7);
    expect([...document.head.children]).toEqual(existing);

    unmount();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });


  it("hydrates the root document before rendering the app child", () => {
    document.head.replaceChildren();
    document.head.innerHTML = "<title>SSR</title>";
    document.body.innerHTML = "<div>Hi</div><!--$vchildren-->";

    const serverAppRoot = document.body.querySelector("div")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const createDocument = $template<HTMLHtmlElement>(
      "<html><head><title>SSR</title></head><body><!--$vchildren--></body></html>",
    );
    const createApp = $template<HTMLDivElement>("<div>Hi</div>");
    let appCalls = 0;

    const App = $cmpnt(() => {
      appCalls++;
      return createApp();
    });
    const Document = $cmpnt((props: { children: () => JSX.Element }) => {
      const layout = createDocument();
      const body = layout.querySelector("body")!;
      $insert(body, props.children, "children");
      $finishTemplate(layout);
      return layout;
    });

    let layout!: JSX.Element;
    const unmount = hydrateToDOM(() => {
      layout = Document({ children: () => App() });
      return layout;
    }, document);

    expect(layout).toBe(document.documentElement);
    expect(document.body.firstElementChild).toBe(serverAppRoot);
    expect(serverAppRoot.textContent).toBe("Hi");
    expect(appCalls).toBe(1);
    expect(warn).not.toHaveBeenCalled();

    unmount();
    warn.mockRestore();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

});
