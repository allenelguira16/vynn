// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $state } from "../../src/reactivity/state";
import { $finishTemplate, $template } from "../../src/render/$template";
import { $insert } from "../../src/render/$insert";

describe("client dynamic template hydration", () => {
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

  it("maps existing head metadata and creates missing metadata placeholders", () => {
    document.head.replaceChildren();
    document.body.replaceChildren();

    document.head.innerHTML = "<title>Server title</title>";
    document.body.innerHTML = "<main>Server body</main>";

    const serverTitle = document.head.querySelector("title")!;
    const serverBody = document.body.querySelector("main")!;
    const titleText = $state("Client title");
    const createDocument = $template<HTMLHtmlElement>(
      '<html><head><title>Shell<!--$vslabel--><!--$vlabel--></title><meta name="description" content="Template description"><link rel="canonical" href="/template"></head><body><main>Client body</main></body></html>',
    );

    let layout!: HTMLHtmlElement;
    const unmount = hydrateToDOM(() => {
      layout = createDocument();
      const title = layout.querySelector("title")!;
      $insert(title, () => titleText.value, "label");
      $finishTemplate(layout);
      return layout;
    }, document);

    expect(layout).toBe(document.documentElement);
    expect(document.head.querySelector("title")).toBe(serverTitle);
    expect(serverTitle.textContent).toBe("ShellClient title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Template description");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("/template");
    expect(document.body.querySelector("main")).toBe(serverBody);
    expect(document.body.textContent).toBe("Client body");

    unmount();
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

  it("matches existing head metadata by all supported identity attributes", () => {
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
    expect(document.head.children[0]?.getAttribute("charset")).toBe("utf-8");
    expect(document.head.children[1]?.getAttribute("content")).toBe("server");
    expect(document.head.children[2]?.getAttribute("content")).toBe("server");
    expect(document.head.children[3]?.getAttribute("content")).toBe("30");
    expect(document.head.children[4]?.getAttribute("content")).toBe("unkeyed");

    unmount();
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

  it("hydrates a rootless template fragment without replacing its server nodes", () => {
    const container = document.createElement("main");
    container.innerHTML =
      "<!--vynn:fragment:start--><strong>Before</strong>Server<!--$v0--><em>After</em><!--vynn:fragment:end-->";

    const serverStrong = container.querySelector("strong")!;
    const serverText = serverStrong.nextSibling as Text;
    const label = $state("Client");
    const createLayout = $template<DocumentFragment>(
      "<strong>Before</strong><!--$v0--><em>After</em>",
      true,
    );

    let fragment!: DocumentFragment;
    const unmount = hydrateToDOM(() => {
      fragment = createLayout();
      $insert(fragment, () => label.value, "0");
      $finishTemplate(fragment);
      return fragment;
    }, container);

    expect(container.querySelector("strong")).toBe(serverStrong);
    expect(serverText.data).toBe("Client");
    expect(container.textContent).toBe("BeforeClientAfter");

    label.value = "Updated";
    expect(serverText.data).toBe("Updated");
    expect(container.textContent).toBe("BeforeUpdatedAfter");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

});
