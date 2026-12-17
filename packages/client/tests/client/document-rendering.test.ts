// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "@vynn/reactivity/lifecycle";
import { $staticTemplate } from "@vynn/render/internal/render/$template";

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("client document rendering", () => {
  it("uses authored document metadata and preserves only shell resources", () => {
    const previousRoot = document.documentElement;
    const previousHead = document.head;
    const previousBody = document.body;

    previousHead.replaceChildren();
    const shellTitle = document.createElement("title");
    shellTitle.textContent = "Shell title";
    const shellDescription = document.createElement("meta");
    shellDescription.name = "description";
    shellDescription.content = "Shell description";
    const shellIcon = document.createElement("link");
    shellIcon.rel = "icon";
    shellIcon.href = "/shell-icon.svg";
    const shellStylesheet = document.createElement("link");
    shellStylesheet.rel = "stylesheet";
    shellStylesheet.href = "/shell.css";
    const shellPreload = document.createElement("link");
    shellPreload.rel = "modulepreload preload";
    shellPreload.href = "/client.js";
    const viteClient = document.createElement("script");
    viteClient.type = "module";
    viteClient.src = "/@vite/client";

    previousHead.append(
      shellTitle,
      shellDescription,
      shellIcon,
      shellStylesheet,
      shellPreload,
      viteClient,
    );

    const shellBodyNode = document.createElement("aside");
    shellBodyNode.id = "persistent-shell";
    previousBody.replaceChildren(shellBodyNode);

    const createDocument = $staticTemplate<HTMLHtmlElement>(
      '<html lang="en"><head><title>App title</title><meta name="description" content="App description"><link rel="icon" href="/app-icon.svg"></head><body><main>Application content</main></body></html>',
    );

    const unmount = renderToDOM(createDocument, document);

    expect(document.documentElement).not.toBe(previousRoot);
    expect(document.title).toBe("App title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("App description");
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute("href"))
      .toBe("/app-icon.svg");
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBe(shellStylesheet);
    expect(document.head.querySelector('link[rel~="modulepreload"]')).toBe(shellPreload);
    expect(document.head.querySelector('script[src="/@vite/client"]')).toBe(viteClient);
    expect(document.head.contains(shellTitle)).toBe(false);
    expect(document.head.contains(shellDescription)).toBe(false);
    expect(document.head.contains(shellIcon)).toBe(false);
    expect(document.body.firstChild).toBe(shellBodyNode);
    expect(document.body.querySelector("main")?.textContent).toBe("Application content");

    unmount();

    expect(document.documentElement).toBe(previousRoot);
    expect(document.head).toBe(previousHead);
    expect(document.body).toBe(previousBody);
    expect(previousHead.querySelector("title")).toBe(shellTitle);
    expect(previousHead.querySelector('meta[name="description"]')).toBe(shellDescription);
    expect(previousHead.querySelector('link[rel="icon"]')).toBe(shellIcon);
    expect(previousHead.querySelector('link[rel="stylesheet"]')).toBe(shellStylesheet);
    expect(previousHead.querySelector('link[rel~="modulepreload"]')).toBe(shellPreload);
    expect(previousHead.querySelector('script[src="/@vite/client"]')).toBe(viteClient);
    expect(previousBody.firstChild).toBe(shellBodyNode);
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
      ],
      document,
    )).toThrow("Rendering into a Document requires a single <html> root element.");
  });

  it("disposes the partial owner when a document root is rejected", () => {
    const previousRoot = document.documentElement;
    let cleanupCount = 0;

    expect(() => renderToDOM(() => {
      onDestroy(() => cleanupCount++);
      return document.createElement("main");
    }, document)).toThrow(
      "Rendering into a Document requires a single <html> root element.",
    );

    expect(cleanupCount).toBe(1);
    expect(document.documentElement).toBe(previousRoot);
  });

  it("requires both head and body in a document template", () => {
    const root = document.createElement("html");
    root.append(document.createElement("body"));

    expect(() => renderToDOM(() => root, document)).toThrow(
      "Rendering into a Document requires both <head> and <body> elements.",
    );
  });
});
