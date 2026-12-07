// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $for } from "../../src/render/$for";
import { $if } from "../../src/render/$if";
import { $insert } from "../../src/render/$insert";
import { $template } from "../../src/render/$template";
import { $state, type State } from "../../src/reactivity/state";

type Item = { id: string; label: string };

describe("render conditionals and keyed list reconciliation", () => {
  it("keeps a branch's DOM nodes alive when keepAlive is enabled", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const cached = document.createElement("span");
    cached.textContent = "preserved";
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => visible.value,
          () => cached,
          undefined,
          { keepAlive: true },
        ),
      );
      return section;
    }, container);

    expect(section.firstElementChild).toBe(cached);

    visible.value = false;
    expect(section.contains(cached)).toBe(false);
    expect(section.textContent).toBe("");

    visible.value = true;
    expect(section.firstElementChild).toBe(cached);
    expect(section.textContent).toBe("preserved");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reuses keyed rows when items move and when an item object is replaced", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const rows = new Map<string, HTMLLIElement>();
    const destroyed: string[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => {
            const id = item.value.id;
            let row = rows.get(id);

            if (!row) {
              row = document.createElement("li");
              rows.set(id, row);
              $insert(row, () => item.value.label);
              onDestroy(() => destroyed.push(id));
            }

            return row;
          },
          (item) => item.id,
        ),
      );
      return list;
    }, container);

    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;

    expect([...list.querySelectorAll("li")]).toEqual([alpha, beta]);
    expect(list.textContent).toBe("AlphaBeta");

    items.value = [
      { id: "b", label: "Beta updated" },
      { id: "a", label: "Alpha updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([beta, alpha]);
    expect(list.textContent).toBe("Beta updatedAlpha updated");
    expect(destroyed).toEqual([]);

    items.value = [{ id: "a", label: "Alpha updated" }];

    expect([...list.querySelectorAll("li")]).toEqual([alpha]);
    expect(destroyed).toEqual(["b"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["b", "a"]);
  });

  it("keeps direct component rows reactive and disposes them after keyed removal", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const destroyed: string[] = [];
    const createRowTemplate = $template<HTMLLIElement>("<li><!--$v0--></li>");
    const Row = $cmpnt((props: { item: Item }) => {
      const row = createRowTemplate();
      $insert(row, () => props.item.label, "0");
      onDestroy(() => destroyed.push(props.item.id));
      return row;
    });
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item: State<Item>) =>
              Row({
                get item() {
                  return item.value;
                },
              }),
            (item) => item.id,
            false,
            true,
            false,
          ),
      );
      return list;
    }, container);

    const [alpha, beta] = [...list.querySelectorAll("li")];

    expect(list.textContent).toBe("AlphaBeta");

    items.value = [
      { id: "b", label: "Beta updated" },
      { id: "a", label: "Alpha updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([beta, alpha]);
    expect(list.textContent).toBe("Beta updatedAlpha updated");
    expect(destroyed).toEqual([]);

    items.value = [{ id: "a", label: "Alpha final" }];

    expect([...list.querySelectorAll("li")]).toEqual([alpha]);
    expect(list.textContent).toBe("Alpha final");
    expect(destroyed).toEqual(["b"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["b", "a"]);
  });
});
