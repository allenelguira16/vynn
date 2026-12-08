/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { $cmpnt } from "../src/render/component";
import { $insert } from "../src/render/insert";
import { $staticTemplate, $template } from "../src/render/template";
import { $state } from "../src/reactivity/state";
import { hydrateToDOM } from "../src/client/hydrate-to-dom";

describe("DOM hydration", () => {
  it("claims a dynamic slot while preserving static content after it", () => {
    const host = document.createElement("div");
    host.innerHTML = '<main><p>Static<!--/-->server text<!--$v0--> After</p></main>';
    const existingMain = host.firstElementChild;
    const existingParagraph = existingMain?.firstElementChild;
    const serverText = existingParagraph?.childNodes[2];
    const count = $state("client text");

    const App = $cmpnt(() => {
      const main = $template<HTMLElement>(
        '<main><p>Static<!--$v0--> After</p></main>'
      )();
      const paragraph = main.firstElementChild!;
      $insert(paragraph, () => count.value, "0");
      return main;
    });

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(existingMain);
    expect(host.querySelector("p")).toBe(existingParagraph);
    expect(host.textContent).toBe("Staticclient text After");
    expect(host.querySelector("p")!.childNodes[1]).toBe(serverText);

    count.value = "updated";
    expect(host.textContent).toBe("Staticupdated After");

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates a nested static template inside a dynamic slot", () => {
    const host = document.createElement("div");
    host.innerHTML = '<main><ul><li>server item</li><!--$v0--></ul><footer>Static footer</footer></main>';
    const existingMain = host.firstElementChild;
    const existingListItem = host.querySelector("li");

    const App = $cmpnt(() => {
      const main = $template<HTMLElement>(
        '<main><ul><!--$v0--></ul><footer>Static footer</footer></main>'
      )();
      const list = main.querySelector("ul")!;
      $insert(list, () => $staticTemplate<HTMLLIElement>("<li>client item</li>")(), "0");
      return main;
    });

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(existingMain);
    expect(host.querySelector("li")).toBe(existingListItem);
    expect(host.textContent).toBe("client itemStatic footer");

    dispose();
  });


  it("replaces an incompatible nested template and avoids claiming stale nodes", () => {
    const host = document.createElement("div");
    host.innerHTML = "<main><span>server node</span></main>";

    const App = $cmpnt(() =>
      $template<HTMLElement>("<main><strong>client node</strong></main>")()
    );

    const dispose = hydrateToDOM(App, host);

    expect(host.innerHTML).toBe("<main><strong>client node</strong></main>");
    expect(host.querySelector("span")).toBeNull();

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("replaces a template when the server has extra trailing children", () => {
    const host = document.createElement("div");
    host.innerHTML = "<main><p>server text</p><aside>stale server node</aside></main>";
    const existingMain = host.firstElementChild;

    const App = $cmpnt(() =>
      $staticTemplate<HTMLElement>("<main><p>client text</p></main>")()
    );
    const dispose = hydrateToDOM(App, host);

    expect(host.innerHTML).toBe("<main><p>client text</p></main>");
    expect(host.firstElementChild).not.toBe(existingMain);

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("claims static text nodes and keeps their DOM identity", () => {
    const host = document.createElement("div");
    host.innerHTML = "<main><h1>Hello</h1></main>";
    const text = host.querySelector("h1")!.firstChild;

    const App = $cmpnt(() => $staticTemplate<HTMLElement>("<main><h1>Hello</h1></main>")());
    const dispose = hydrateToDOM(App, host);

    expect(host.querySelector("h1")!.firstChild).toBe(text);
    dispose();
  });
});
