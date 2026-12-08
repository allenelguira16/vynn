/** @vitest-environment jsdom */

import { afterEach, describe, expect, it } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { $cmpnt } from "../src/render/component";
import { $registerHead, $registerHeadGroup } from "../src/render/head-runtime";
import { $state } from "../src/reactivity/state";

describe("document head runtime", () => {
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("reactively updates title and restores an existing title on unmount", () => {
    const initial = document.createElement("title");
    initial.textContent = "Shell title";
    document.head.appendChild(initial);

    const title = $state("First");
    const App = $cmpnt(() => {
      $registerHead("title", () => ({ children: "App " + title.value }));
      return document.createElement("main");
    });

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    expect(document.title).toBe("App First");

    title.value = "Second";
    expect(document.title).toBe("App Second");

    dispose();
    expect(document.title).toBe("Shell title");
    expect(initial.parentNode).toBe(document.head);
  });

  it("registers head declarations inside an atomic owner group", () => {
    const App = $cmpnt(() => {
      $registerHeadGroup(() => {
        $registerHead("title", () => ({ children: "Grouped title" }));
        $registerHead("meta", () => ({
          name: "description",
          content: "Grouped description"
        }));
      });

      return document.createElement("main");
    });

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    expect(document.title).toBe("Grouped title");
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Grouped description");

    dispose();

    expect(document.querySelector('meta[name="description"]')).toBeNull();
    expect(document.querySelector("title")).toBeNull();
  });

  it("uses the most recently registered singleton declaration", () => {
    const First = $cmpnt(() => {
      $registerHead("title", { children: "First title" });
      return document.createElement("span");
    });
    const Second = $cmpnt(() => {
      $registerHead("title", { children: "Second title" });
      return document.createElement("span");
    });

    const App = $cmpnt(() => {
      First();
      Second();
      return document.createElement("main");
    });

    const target = document.createElement("div");
    const dispose = renderToDOM(App, target);

    expect(document.title).toBe("Second title");

    dispose();
    expect(document.querySelector("title")).toBeNull();
  });
});
