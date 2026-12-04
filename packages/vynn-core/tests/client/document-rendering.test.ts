// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $registerHead } from "../../src/render/head-runtime";
import { $staticTemplate } from "../../src/render/$template";
import type { JSX } from "../../src/types/jsx";

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("client document rendering", () => {
  it("preserves shell resources and body nodes, then restores the original document on unmount", () => {
    const previousRoot = document.documentElement;
    const previousHead = document.head;
    const previousBody = document.body;

    previousHead.replaceChildren();

    const shellTitle = document.createElement("title");
    shellTitle.textContent = "Shell title";

    const shellDescription = document.createElement("meta");
    shellDescription.name = "description";
    shellDescription.content = "Shell description";

    const shellTheme = document.createElement("meta");
    shellTheme.name = "theme-color";
    shellTheme.content = "#18202a";

    const shellStylesheet = document.createElement("link");
    shellStylesheet.rel = "stylesheet";
    shellStylesheet.href = "/shell.css";

    const shellIcon = document.createElement("link");
    shellIcon.rel = "icon";
    shellIcon.href = "/favicon.ico";

    previousHead.append(
      shellTitle,
      shellDescription,
      shellTheme,
      shellStylesheet,
      shellIcon,
    );

    const shellBodyNode = document.createElement("aside");
    shellBodyNode.id = "persistent-shell";
    shellBodyNode.textContent = "Persistent shell content";
    previousBody.replaceChildren(shellBodyNode);

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      '<html lang="en"><head><title>Template title</title><meta name="viewport" content="width=device-width"></head><body><main>Application content</main></body></html>',
    );

    const unmount = renderToDOM(() => {
      $registerHead("title", { children: "Managed title" });
      $registerHead("meta", {
        name: "description",
        content: "Managed description",
      });
      return createDocument();
    }, document);

    const nextRoot = document.documentElement;

    expect(nextRoot).not.toBe(previousRoot);
    expect(nextRoot.lang).toBe("en");
    expect(document.title).toBe("Managed title");
    expect(document.head.querySelectorAll("title")).toHaveLength(1);
    expect(
      document.head.querySelector('meta[name="description"]')?.getAttribute("content"),
    ).toBe("Managed description");
    expect(
      document.head.querySelector('meta[name="theme-color"]'),
    ).toBe(shellTheme);
    expect(document.head.querySelector('meta[name="viewport"]')).not.toBeNull();
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBe(shellStylesheet);
    expect(document.head.querySelector('link[rel="icon"]')).toBe(shellIcon);
    expect(document.body.lastChild).toBe(shellBodyNode);
    expect(document.body.querySelector("main")?.textContent).toBe("Application content");

    unmount();

    expect(document.documentElement).toBe(previousRoot);
    expect(document.head).toBe(previousHead);
    expect(document.body).toBe(previousBody);
    expect(previousHead.querySelector("title")).toBe(shellTitle);
    expect(previousHead.querySelector('meta[name="description"]')).toBe(shellDescription);
    expect(previousHead.querySelector('meta[name="theme-color"]')).toBe(shellTheme);
    expect(previousHead.querySelector('link[rel="stylesheet"]')).toBe(shellStylesheet);
    expect(previousHead.querySelector('link[rel="icon"]')).toBe(shellIcon);
    expect(previousBody.firstChild).toBe(shellBodyNode);
    expect(previousBody.querySelector("main")).toBeNull();
  });

  it("rejects invalid selectors and document roots", () => {
    expect(() => renderToDOM(() => "missing", "#missing-root"))
      .toThrow("Node must be a Document, Element, or DocumentFragment");

    expect(() => renderToDOM(
      () => document.createElement("main"),
      document,
    )).toThrow("Rendering into a Document requires a single <html> root element.");

    expect(() => renderToDOM(
      () => [
        document.createElement("html"),
        document.createElement("aside"),
      ] as JSX.Element,
      document,
    )).toThrow("Rendering into a Document requires a single <html> root element.");
  });

  it("requires both head and body in a document template", () => {
    const root = document.createElement("html");
    root.append(document.createElement("body"));

    expect(() => renderToDOM(() => root, document)).toThrow(
      "Rendering into a Document requires both <head> and <body> elements.",
    );
  });

  it("preserves non-duplicate metadata and trims duplicate fallback entries", () => {
    const originalHead = document.head;
    originalHead.replaceChildren();

    const oldTitle = document.createElement("title");
    oldTitle.textContent = "Shell title";

    const fallback = document.createElement("template");
    fallback.setAttribute("data-vynn-head-fallback", "");
    fallback.innerHTML = '<title>Duplicate title</title><meta name="description" content="Fallback description">';

    const ogImage = document.createElement("meta");
    ogImage.setAttribute("property", "og:image");
    ogImage.content = "/shell-image.png";

    originalHead.append(oldTitle, fallback, ogImage);

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      '<html><head><title>App title</title><meta name="viewport" content="width=device-width"><meta property="og:image" content="/app-image.png"></head><body>App</body></html>',
    );

    const unmount = renderToDOM(createDocument, document);
    const nextFallback = document.head.querySelector<HTMLTemplateElement>(
      "template[data-vynn-head-fallback]",
    );

    expect(document.head.querySelectorAll("title")).toHaveLength(1);
    expect(document.head.querySelector('meta[name="description"]')).toBeNull();
    expect(nextFallback?.content.querySelector("title")).toBeNull();
    expect(nextFallback?.content.querySelector<HTMLMetaElement>('meta[name="description"]')?.content)
      .toBe("Fallback description");
    expect(document.head.querySelectorAll('meta[property="og:image"]')).toHaveLength(2);

    unmount();
  });

  it("does not preserve an empty fallback template", () => {
    const fallback = document.createElement("template");
    fallback.setAttribute("data-vynn-head-fallback", "");
    fallback.innerHTML = "<title>Old title</title>";
    document.head.replaceChildren(fallback);

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      "<html><head><title>New title</title></head><body>App</body></html>",
    );

    const unmount = renderToDOM(createDocument, document);

    expect(document.head.querySelector("template[data-vynn-head-fallback]")).toBeNull();
    expect(document.head.querySelector("title")?.textContent).toBe("New title");

    unmount();
  });


  it("renders into a DocumentFragment and removes every root on unmount", () => {
    const container = document.createDocumentFragment();
    const first = document.createElement("span");
    const second = document.createElement("b");

    const unmount = renderToDOM(() => [first, second] as JSX.Element, container);

    expect([...container.childNodes]).toEqual([first, second]);

    unmount();

    expect(container.childNodes).toHaveLength(0);
  });


  it("preserves unique link metadata and Open Graph collection entries", () => {
    const originalHead = document.head;
    originalHead.replaceChildren();

    const shellCanonical = document.createElement("link");
    shellCanonical.rel = "canonical";
    shellCanonical.href = "/shell";

    const shellStylesheet = document.createElement("link");
    shellStylesheet.rel = "stylesheet";
    shellStylesheet.href = "/shell.css";

    const shellAlternate = document.createElement("link");
    shellAlternate.rel = "alternate";
    shellAlternate.href = "/shell-language";

    const shellAsset = document.createElement("link");
    shellAsset.href = "/shell-asset";

    const shellTheme = document.createElement("meta");
    shellTheme.name = "theme-color";
    shellTheme.content = "#shell";

    const shellVideo = document.createElement("meta");
    shellVideo.setAttribute("property", "og:video:width");
    shellVideo.content = "1200";

    const shellAudio = document.createElement("meta");
    shellAudio.setAttribute("property", "og:audio:title");
    shellAudio.content = "Shell audio";

    const shellLocale = document.createElement("meta");
    shellLocale.setAttribute("property", "og:locale:alternate");
    shellLocale.content = "en_US";

    originalHead.append(
      shellCanonical,
      shellStylesheet,
      shellAlternate,
      shellAsset,
      shellTheme,
      shellVideo,
      shellAudio,
      shellLocale,
    );

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      '<html><head><link rel="canonical" href="/app"><link rel="stylesheet" href="/app.css"><link rel="alternate" href="/app-language"><link href="/app-asset"><meta name="theme-color" content="#app"><meta property="og:video:width" content="1920"></head><body>App</body></html>',
    );

    const unmount = renderToDOM(createDocument, document);
    const nextHead = document.head;

    expect(nextHead.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(nextHead.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("/app");
    expect(nextHead.querySelector('link[rel="stylesheet"][href="/shell.css"]'))
      .toBe(shellStylesheet);
    expect(nextHead.querySelector('link[rel="alternate"][href="/shell-language"]'))
      .toBe(shellAlternate);
    expect(nextHead.querySelector('link[href="/shell-asset"]')).toBe(shellAsset);
    expect(nextHead.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#app");
    expect(nextHead.querySelectorAll('meta[property="og:video:width"]')).toHaveLength(2);
    expect(nextHead.querySelector('meta[property="og:audio:title"]')).toBe(shellAudio);
    expect(nextHead.querySelector('meta[property="og:locale:alternate"]')).toBe(shellLocale);

    unmount();
  });


  it("preserves property and http-equiv metadata and restores a newly created document", () => {
    const shellProperty = document.createElement("meta");
    shellProperty.setAttribute("property", "article:author");
    shellProperty.content = "Vynn";

    const shellHttpEquiv = document.createElement("meta");
    shellHttpEquiv.setAttribute("http-equiv", "refresh");
    shellHttpEquiv.content = "30";

    document.head.replaceChildren(shellProperty, shellHttpEquiv);

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      "<html><head><title>Application</title></head><body>App</body></html>",
    );
    const unmount = renderToDOM(createDocument, document);

    expect(document.head.querySelector('meta[property="article:author"]')).toBe(shellProperty);
    expect(document.head.querySelector('meta[http-equiv="refresh"]')).toBe(shellHttpEquiv);

    unmount();
    expect(() => unmount()).toThrow("Can only unmount if the app is mounted");

    const emptyDocument = document.implementation.createHTMLDocument("");
    emptyDocument.removeChild(emptyDocument.documentElement);

    const unmountNewDocument = renderToDOM(createDocument, emptyDocument);
    expect(emptyDocument.documentElement?.localName).toBe("html");

    unmountNewDocument();
    expect(emptyDocument.documentElement).toBeNull();
  });


});
