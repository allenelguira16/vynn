/** @vitest-environment jsdom */

import { afterEach, describe, expect, it } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { $registerHead, $registerHeadGroup } from "../src/render/head-runtime";

afterEach(() => {
  document.head.innerHTML = "";
});

describe("head runtime normalization edge coverage", () => {
  it("normalizes content, style, boolean attributes, callbacks, and identity fallbacks", () => {
    const identities: string[] = [];
    const App = () => {
      identities.push($registerHead("meta", { charset: "utf-8" }).identity);
      identities.push($registerHead("meta", {
        property: "og:title",
        content: () => "function value",
        children: undefined,
        style: " color: red ",
        async: true,
        defer: false,
        "data-ready": false,
        ref: { current: null },
        key: false,
        onClick: () => undefined
      }).identity);
      identities.push($registerHead("meta", {
        "http-equiv": "refresh",
        style: 123,
        content: "0"
      }).identity);
      identities.push($registerHead("meta", {
        key: "stable",
        content: "keyed"
      }).identity);
      identities.push($registerHead("meta", { content: "unkeyed" }).identity);
      $registerHead("title", {
        children: () => [null, undefined, false, "Name ", [3, 4n, () => "nested"]]
      });
      identities.push($registerHead("link", {
        rel: "icon",
        href: "/favicon.ico"
      }).identity);
      identities.push($registerHead("link", {
        key: "stylesheet",
        rel: "stylesheet",
        href: "/app.css"
      }).identity);
      identities.push($registerHead("link", {}).identity);
      return document.createElement("main");
    };

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    expect(identities[0]).toBe("meta:charset");
    expect(identities[1]).toBe("meta:property:og:title");
    expect(identities[2]).toBe("meta:http-equiv:refresh");
    expect(identities[3]).toBe("meta:key:stable");
    expect(identities[4]).toMatch(/^meta:entry:/);
    expect(identities[5]).toBe("link:icon:/favicon.ico");
    expect(identities[6]).toBe("link:key:stylesheet");
    expect(identities[7]).toMatch(/^link:entry:/);

    const property = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')!;
    expect(property.content).toBe("function value");
    expect(document.title).toBe("Name 34nested");
    expect(property.getAttribute("style")).toBe(" color: red ");
    expect(property.hasAttribute("async")).toBe(true);
    expect(property.hasAttribute("defer")).toBe(false);
    expect(property.getAttribute("data-ready")).toBe("false");
    expect(property.hasAttribute("ref")).toBe(false);
    expect(property.hasAttribute("onClick")).toBe(false);

    const refresh = document.querySelector<HTMLMetaElement>('meta[http-equiv="refresh"]')!;
    expect(refresh.hasAttribute("style")).toBe(false);

    dispose();
    expect(document.head.children).toHaveLength(0);
  });

  it("rejects vbscript URLs after whitespace normalization", () => {
    const target = document.createElement("div");

    expect(() => renderToDOM(() => {
      $registerHead("link", {
        rel: "canonical",
        href: " vbscript:alert(1)"
      });
      return document.createElement("main");
    }, target)).toThrow(/Unsafe URL/);
  });

  it("disposes a partially initialized head group when its render callback throws", () => {
    const target = document.createElement("div");

    expect(() => renderToDOM(() => {
      $registerHeadGroup(() => {
        $registerHead("title", { children: "must be discarded" });
        $registerHead("meta", { name: "description", content: "must be discarded" });
        throw new Error("group initialization failed");
      });
      return document.createElement("main");
    }, target)).toThrow("group initialization failed");

    expect(document.querySelector("title")).toBeNull();
    expect(document.querySelector('meta[name="description"]')).toBeNull();
  });
});
