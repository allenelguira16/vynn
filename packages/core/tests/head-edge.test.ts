/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { $registerHead, $registerHeadGroup } from "../src/render/head-runtime";
import { createOwner, disposeOwner, runWithOwner } from "../src/life-cycle/owner";
import { $state } from "../src/reactivity/state";

afterEach(() => {
  document.head.innerHTML = "";
  vi.unstubAllEnvs();
});

describe("document head runtime edge cases", () => {
  it("requires an owner for head declarations and groups", () => {
    expect(() => $registerHead("title", { children: "outside" }))
      .toThrow(/requires an active owner/);
    expect(() => $registerHeadGroup(() => undefined))
      .toThrow(/requires an active owner/);
  });

  it("normalizes aliases, styles, booleans, events, refs, and nested title children", () => {
    const title = $state("Vynn");
    const App = () => {
      $registerHead("title", () => ({
        children: ["Welcome ", title.value, ["!"]]
      }));
      $registerHead("meta", {
        name: "description",
        content: "runtime metadata",
        className: "head-meta",
        htmlFor: "head-target",
        hidden: true,
        disabled: false,
        "data-ready": false,
        style: {
          marginTop: " 2px ",
          "--accent": " blue ",
          opacity: "",
          display: null
        },
        ref: { current: null },
        onClick: () => undefined
      });
      return document.createElement("main");
    };

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')!;

    expect(document.title).toBe("Welcome Vynn!");
    expect(meta.getAttribute("class")).toBe("head-meta");
    expect(meta.getAttribute("for")).toBe("head-target");
    expect(meta.hasAttribute("hidden")).toBe(true);
    expect(meta.hasAttribute("disabled")).toBe(false);
    expect(meta.getAttribute("data-ready")).toBe("false");
    expect(meta.getAttribute("style")).toBe("margin-top:2px;--accent:blue");
    expect(meta.hasAttribute("ref")).toBe(false);
    expect(meta.hasAttribute("onClick")).toBe(false);

    title.value = "Core";
    expect(document.title).toBe("Welcome Core!");

    dispose();
    expect(document.querySelector("title")).toBeNull();
    expect(document.querySelector('meta[name="description"]')).toBeNull();
  });

  it("rejects invalid attribute names and unsafe URL schemes", () => {
    const target = document.createElement("div");

    expect(() => renderToDOM(() => {
      $registerHead("meta", { "bad name": "value" });
      return document.createElement("main");
    }, target)).toThrow(/Invalid head attribute name/);

    expect(() => renderToDOM(() => {
      $registerHead("link", { rel: "canonical", href: "java\nscript:alert(1)" });
      return document.createElement("main");
    }, target)).toThrow(/Unsafe URL/);
  });

  it("reuses and restores initial meta and link elements", () => {
    const meta = document.createElement("meta");
    meta.name = "description";
    meta.content = "Original description";
    meta.setAttribute("data-original", "yes");
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = "/original.svg";
    link.setAttribute("type", "image/x-icon");
    link.setAttribute("data-original", "yes");
    document.head.append(meta, link);

    const App = () => {
      $registerHead("meta", { name: "description", content: "App description" });
      $registerHead("link", { rel: "icon", href: "/original.svg", type: "image/svg+xml" });
      return document.createElement("main");
    };

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    expect(document.querySelector('meta[name="description"]')).toBe(meta);
    expect(meta.content).toBe("App description");
    expect(meta.hasAttribute("data-original")).toBe(false);
    expect(document.querySelector('link[rel="icon"]')).toBe(link);
    expect(link.getAttribute("href")).toBe("/original.svg");
    expect(link.getAttribute("type")).toBe("image/svg+xml");

    dispose();

    expect(meta.content).toBe("Original description");
    expect(meta.getAttribute("data-original")).toBe("yes");
    expect(link.getAttribute("href")).toBe("/original.svg");
    expect(link.getAttribute("type")).toBe("image/x-icon");
    expect(link.getAttribute("data-original")).toBe("yes");
  });

  it("changes identity when reactive metadata keys change and removes the prior generated entry", () => {
    const name = $state("description");
    const content = $state("first");
    const App = () => {
      $registerHead("meta", () => ({
        name: name.value,
        content: content.value
      }));
      return document.createElement("main");
    };

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    const initial = document.querySelector<HTMLMetaElement>('meta[name="description"]')!;
    expect(initial.content).toBe("first");

    name.value = "keywords";
    content.value = "second";

    const updated = document.querySelector<HTMLMetaElement>('meta[name="keywords"]')!;
    expect(updated).not.toBe(initial);
    expect(updated.content).toBe("second");
    expect(initial.parentNode).toBeNull();

    dispose();
    expect(updated.parentNode).toBeNull();
  });

  it("restores the earlier singleton declaration when a later owner is disposed", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);

    runWithOwner(parent, () => {
      $registerHead("meta", { charset: "utf-8", content: "first" });
    });
    runWithOwner(child, () => {
      $registerHead("meta", { charset: "utf-8", content: "second" });
    });

    const charset = document.querySelector<HTMLMetaElement>('meta[charset="utf-8"]')!;
    expect(charset.content).toBe("second");

    disposeOwner(child);
    expect(charset.content).toBe("first");

    disposeOwner(parent);
    expect(charset.parentNode).toBeNull();
  });
});
