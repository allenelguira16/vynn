// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $for } from "../../src/render/$for";
import { $if } from "../../src/render/$if";
import { $insert } from "../../src/render/$insert";
import { $nodes } from "../../src/render/$nodes";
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

  it("disposes a conditional branch owner synchronously when the branch changes", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const destroyed: string[] = [];
    const Child = $cmpnt(() => {
      onDestroy(() => destroyed.push("child"));
      return document.createElement("span");
    });
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(section, () => $if(() => visible.value, () => Child()));
      return section;
    }, container);

    expect(section.querySelector("span")).not.toBeNull();
    expect(destroyed).toEqual([]);

    visible.value = false;

    expect(section.querySelector("span")).toBeNull();
    expect(destroyed).toEqual(["child"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["child"]);
  });

  it("disposes a replaced dynamic range and its component owners synchronously", () => {
    const container = document.createElement("div");
    const show = $state(true);
    const destroyed: string[] = [];
    const Child = $cmpnt(() => {
      onDestroy(() => destroyed.push("child"));
      return document.createElement("span");
    });
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => show.value
          ? $nodes(() => Child())
          : document.createTextNode("hidden"),
      );
      return section;
    }, container);

    expect(section.querySelector("span")).not.toBeNull();
    expect(destroyed).toEqual([]);

    show.value = false;

    expect(section.querySelector("span")).toBeNull();
    expect(section.textContent).toBe("hidden");
    expect(destroyed).toEqual(["child"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["child"]);
  });

  it("retains a conditional branch owner while keepAlive is enabled", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const destroyed: string[] = [];
    const Child = $cmpnt(() => {
      onDestroy(() => destroyed.push("child"));
      const span = document.createElement("span");
      span.textContent = "preserved";
      return span;
    });
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => visible.value,
          () => Child(),
          undefined,
          { keepAlive: true },
        ),
      );
      return section;
    }, container);

    const original = section.querySelector("span");
    expect(original?.textContent).toBe("preserved");

    visible.value = false;
    expect(section.querySelector("span")).toBeNull();
    expect(destroyed).toEqual([]);

    visible.value = true;
    expect(section.querySelector("span")).toBe(original);
    expect(destroyed).toEqual([]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["child"]);
  });

  it("stops list reconciliation when its containing range is removed", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const items = $state([1, 2]);
    let itemReads = 0;
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(section, () =>
        visible.value
          ? $for(
              () => {
                itemReads++;
                return items.value;
              },
              (item) => {
                const row = document.createElement("span");
                row.textContent = String(item);
                return row;
              },
            )
          : document.createTextNode("hidden"),
      );
      return section;
    }, container);

    expect(section.textContent).toBe("12");
    expect(itemReads).toBeGreaterThan(0);

    visible.value = false;

    expect(section.textContent).toBe("hidden");
    const readsAfterRemoval = itemReads;

    items.value = [3, 4, 5];

    expect(itemReads).toBe(readsAfterRemoval);
    expect(section.textContent).toBe("hidden");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("moves keyed component rows without disposing their row owners", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ]);
    const rows = new Map<string, HTMLLIElement>();
    const destroyed: string[] = [];
    const Row = $cmpnt((props: { item: Item }) => {
      const row = document.createElement("li");
      rows.set(props.item.id, row);
      $insert(row, () => props.item.label);
      onDestroy(() => destroyed.push(props.item.id));
      return row;
    });
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item: State<Item>) => Row({
            get item() {
              return item.value;
            },
          }),
          (item) => item.id,
        ),
      );
      return list;
    }, container);

    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;
    const gamma = rows.get("c")!;
    const initialItems = items.value;

    items.value = [initialItems[2]!, initialItems[0]!, initialItems[1]!];

    const renderedRows = [...list.querySelectorAll("li")];
    expect(renderedRows).toHaveLength(3);
    expect(renderedRows[0]).toBe(gamma);
    expect(renderedRows[1]).toBe(alpha);
    expect(renderedRows[2]).toBe(beta);
    expect(list.textContent).toBe("GammaAlphaBeta");
    expect(destroyed).toEqual([]);

    unmount();

    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["c", "b", "a"]);
  });

  it("keeps stable keyed component rows reactive when their item object is replaced", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const destroyed: string[] = [];
    const Row = $cmpnt((props: { item: Item }) => {
      const row = document.createElement("li");
      $insert(row, () => props.item.label);
      onDestroy(() => destroyed.push(props.item.id));
      return row;
    });
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item: State<Item>) => Row({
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
      { id: "a", label: "Alpha updated" },
      { id: "b", label: "Beta updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([alpha, beta]);
    expect(list.textContent).toBe("Alpha updatedBeta updated");
    expect(destroyed).toEqual([]);

    items.value = [{ id: "b", label: "Beta updated" }];

    expect([...list.querySelectorAll("li")]).toEqual([beta]);
    expect(list.textContent).toBe("Beta updated");
    expect(destroyed).toEqual(["a"]);

    unmount();

    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["a", "b"]);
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
});
