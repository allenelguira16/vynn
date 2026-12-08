/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import type { JSX } from "../src/types/jsx";
import { renderToDOM } from "../src/client/render-to-dom";
import { $cmpnt } from "../src/render/component";
import { $for } from "../src/render/flow";
import { $insert } from "../src/render/insert";
import { $scope } from "../src/render/scope";
import { $state } from "../src/reactivity/state";

describe("managed render ranges", () => {
  it("moves nested ranges including nodes inserted after their initial render", () => {
    type Item = { id: string };
    const target = document.createElement("main");
    const items = $state<Item[]>([{ id: "a" }, { id: "b" }]);
    const showExtra = $state(false);
    let list!: HTMLUListElement;

    const App = $cmpnt(() => {
      list = document.createElement("ul");

      $insert(list, () => $for(
        () => items.value,
        item => {
          const row = document.createElement("li");
          row.dataset.id = item.value.id;
          row.textContent = item.value.id;

          return [
            row,
            () => showExtra.value
              ? Object.assign(document.createElement("small"), { textContent: item.value.id + "-extra" })
              : undefined
          ] as unknown as JSX.Element;
        },
        item => item.id
      ));

      return list;
    });

    const dispose = renderToDOM(App, target);

    showExtra.value = true;
    expect(list.textContent).toBe("aa-extra bb-extra".replace(/ /g, ""));

    items.value = [{ id: "b" }, { id: "a" }];

    expect(Array.from(list.querySelectorAll("li")).map(node => node.dataset.id))
      .toEqual(["b", "a"]);
    expect(Array.from(list.querySelectorAll("small")).map(node => node.textContent))
      .toEqual(["b-extra", "a-extra"]);
    expect(list.textContent).toBe("bb-extra aa-extra".replace(/ /g, ""));

    dispose();
  });

  it("disposes a scope and its nested owners with the complete range", () => {
    const target = document.createElement("main");
    const destroyed: string[] = [];

    const Scoped = $cmpnt(() => $scope(() => {
      const first = document.createElement("span");
      first.textContent = "first";
      const second = document.createElement("span");
      second.textContent = "second";
      return [first, second] as unknown as JSX.Element;
    }));

    const dispose = renderToDOM(Scoped, target);
    expect(target.textContent).toBe("firstsecond");

    dispose();
    expect(target.childNodes).toHaveLength(0);
    expect(destroyed).toEqual([]);
  });
});
