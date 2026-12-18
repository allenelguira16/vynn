// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { onDestroy } from "@vynn/reactivity";
import { getOwner } from "@vynn/reactivity";
import { $cmpnt } from "@vynn/render";
import { $for, $forItemProps } from "@vynn/render";
import { $if } from "@vynn/render";
import { $insert } from "@vynn/render";
import { $nodes } from "@vynn/render";
import { createStateValue, $state, type State } from "@vynn/reactivity";
import type { JSX } from "@vynn/render";

type Item = { id: string; label: string };

describe("render conditionals and keyed list reconciliation", () => {
  it("uses the row Owner as the reactive item source", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "a", label: "Before" }]);
    let itemState!: State<Item>;
    let rowOwner!: ReturnType<typeof getOwner>;
    let row!: HTMLLIElement;

    const unmount = renderToDOM(() => {
      const list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => {
            itemState = item;
            rowOwner = getOwner();
            row = document.createElement("li");
            $insert(row, () => item.value.label);
            return row;
          },
        ),
      );
      return list;
    }, container);

    expect(itemState).toBe(rowOwner);
    expect(row.textContent).toBe("Before");

    items.value = [{ id: "a", label: "After" }];

    expect(itemState).toBe(rowOwner);
    expect(row.textContent).toBe("After");

    unmount();

    // An accessor retained past row disposal remains readable, as it did when
    // each row owned a separate createStateValue cell.
    expect(itemState.value.label).toBe("After");
  });

  it("keeps direct component props reactive when a positional item is replaced", () => {
    const container = document.createElement("div");
    const item = createStateValue({ label: "Before" });
    const props = $forItemProps(item);
    let row!: HTMLLIElement;

    const unmount = renderToDOM(() => {
      row = document.createElement("li");
      $insert(row, () => props.label);
      return row;
    }, container);

    expect(row.textContent).toBe("Before");

    item.value = { label: "After" };

    expect(container.firstChild).toBe(row);
    expect(row.textContent).toBe("After");

    unmount();
  });

  it("updates a reactive scalar while the consequent branch remains active", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const value = $state("first");
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => visible.value,
          () => (() => value.value) as unknown as JSX.Element,
          () => "hidden",
        ),
      );
      return section;
    }, container);

    expect(section.textContent).toBe("first");

    value.value = "second";
    expect(section.textContent).toBe("second");

    visible.value = false;
    expect(section.textContent).toBe("hidden");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("updates a reactive scalar in the alternate branch", () => {
    const container = document.createElement("div");
    const visible = $state(false);
    const value = $state("alternate one");
    let section!: HTMLElement;

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => visible.value,
          () => "visible",
          () => (() => value.value) as unknown as JSX.Element,
        ),
      );
      return section;
    }, container);

    expect(section.textContent).toBe("alternate one");

    value.value = "alternate two";
    expect(section.textContent).toBe("alternate two");

    visible.value = true;
    expect(section.textContent).toBe("visible");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("disposes the previous render generation when a scalar branch rerenders a component", () => {
    const container = document.createElement("div");
    const generation = $state(1);
    const destroyed: number[] = [];
    let section!: HTMLElement;

    const Child = $cmpnt(() => {
      const current = generation.value;
      onDestroy(() => destroyed.push(current));
      const span = document.createElement("span");
      span.textContent = String(current);
      return span;
    });

    const unmount = renderToDOM(() => {
      section = document.createElement("section");
      $insert(
        section,
        () => $if(
          () => true,
          () => (() => {
            generation.value;
            return Child();
          }) as unknown as JSX.Element,
        ),
      );
      return section;
    }, container);

    const first = section.querySelector("span");
    expect(first?.textContent).toBe("1");

    generation.value = 2;

    const second = section.querySelector("span");
    expect(second).not.toBe(first);
    expect(second?.textContent).toBe("2");
    expect(destroyed).toEqual([1]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual([1, 2]);
  });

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
                row.textContent = String(item.value);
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

  it("uses array positions as the default row identity", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const created: HTMLLIElement[] = [];
    const destroyed: string[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item, index) => {
            const row = document.createElement("li");
            created.push(row);
            $insert(row, () => `${item.value.label}:${index}`);
            const initialId = `position-${index}`;
            onDestroy(() => destroyed.push(initialId));
            return row;
          },
        ),
      );
      return list;
    }, container);

    const first = created[0]!;
    const second = created[1]!;
    expect([...list.querySelectorAll("li")]).toEqual([first, second]);
    expect(list.textContent).toBe("Alpha:0Beta:1");

    // Reordering data does not move positional rows. Each slot receives its
    // new item, while its DOM and row Owner remain associated with that index.
    items.value = [
      { id: "b", label: "Beta updated" },
      { id: "a", label: "Alpha updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([first, second]);
    expect(list.textContent).toBe("Beta updated:0Alpha updated:1");
    expect(created).toHaveLength(2);
    expect(destroyed).toEqual([]);

    // Appending creates one new row; trimming disposes only the removed slot.
    items.value = [
      { id: "x", label: "X" },
      { id: "y", label: "Y" },
      { id: "z", label: "Z" },
    ];
    const third = created[2]!;
    expect([...list.querySelectorAll("li")]).toEqual([first, second, third]);
    expect(list.textContent).toBe("X:0Y:1Z:2");

    items.value = [{ id: "last", label: "Last" }];
    expect([...list.querySelectorAll("li")]).toEqual([first]);
    expect(list.textContent).toBe("Last:0");
    expect(destroyed).toEqual(["position-1", "position-2"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["position-1", "position-2", "position-0"]);
  });

  it("updates scalar row children when their item changes", () => {
    const container = document.createElement("div");
    const items = $state(["one", "two"]);
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => (() => item.value) as unknown as JSX.Element,
        ),
      );
      return list;
    }, container);

    expect(list.textContent).toBe("onetwo");

    items.value = ["first", "second"];

    expect(list.textContent).toBe("firstsecond");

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
          true,
          false,
          true,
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
