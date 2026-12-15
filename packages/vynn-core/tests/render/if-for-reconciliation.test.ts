// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $for } from "../../src/render/$for";
import { $if } from "../../src/render/$if";
import { $insert } from "../../src/render/$insert";
import { setDOMAttributeValue } from "../../src/render/$attr";
import { $state } from "../../src/reactivity/state";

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
          ? () => Child()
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

  it("keeps simple component roots reactive when a positional item is replaced", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "first", label: "First" }]);
    const destroyed: string[] = [];
    let renderCount = 0;
    let list!: HTMLUListElement;

    const Row = $cmpnt((props: { row: Item }) => {
      renderCount++;
      const row = document.createElement("li");
      $insert(row, () => props.row.label);
      onDestroy(() => destroyed.push(props.row.id));
      return row;
    });

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => Row({
            get row() {
              return item.value;
            },
          }),
          undefined,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    const originalRow = list.firstElementChild;
    expect(originalRow?.textContent).toBe("First");
    expect(renderCount).toBe(1);

    items.value = [{ id: "replacement", label: "Replacement" }];

    expect(list.firstElementChild).toBe(originalRow);
    expect(list.textContent).toBe("Replacement");
    expect(renderCount).toBe(1);
    expect(destroyed).toEqual([]);

    items.value = [];

    expect(list.children).toHaveLength(0);
    expect(destroyed).toEqual(["replacement"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["replacement"]);
  });

  it("keeps positional intrinsic rows reactive without rerunning their row factory", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "first", label: "First" }]);
    let renderCount = 0;
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => {
            renderCount++;
            const row = document.createElement("li");
            $insert(row, () => item.value.label);
            return row;
          },
          undefined,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    const originalRow = list.firstElementChild;
    expect(list.textContent).toBe("First");
    expect(renderCount).toBe(1);

    items.value = [{ id: "replacement", label: "Replacement" }];

    expect(list.firstElementChild).toBe(originalRow);
    expect(list.textContent).toBe("Replacement");
    expect(renderCount).toBe(1);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("stages positional appends and truncations without recreating retained rows", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "first", label: "First" },
      { id: "second", label: "Second" },
    ]);
    const rows = new Map<string, HTMLLIElement>();
    const destroyed: string[] = [];
    let renderCount = 0;
    let list!: HTMLUListElement;

    const Row = $cmpnt((props: { item: Item }) => {
      renderCount++;
      const itemId = props.item.id;
      const row = document.createElement("li");
      rows.set(itemId, row);
      $insert(row, () => props.item.label);
      onDestroy(() => destroyed.push(itemId));
      return row;
    });

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => Row({
            get item() {
              return item.value;
            },
          }),
          undefined,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    const first = rows.get("first")!;
    const second = rows.get("second")!;
    expect([...list.children]).toEqual([first, second]);
    expect(renderCount).toBe(2);

    items.value = [
      ...items.value,
      { id: "third", label: "Third" },
    ];

    const third = rows.get("third")!;
    expect([...list.children]).toEqual([first, second, third]);
    expect(list.textContent).toBe("FirstSecondThird");
    expect(renderCount).toBe(3);
    expect(destroyed).toEqual([]);

    items.value = [items.value[0]!];

    expect([...list.children]).toEqual([first]);
    expect(list.textContent).toBe("First");
    expect(renderCount).toBe(3);
    expect(new Set(destroyed)).toEqual(new Set(["second", "third"]));

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(new Set(destroyed)).toEqual(new Set(["first", "second", "third"]));
  });

  it("keeps nested component instances mounted while their row item changes", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "first", label: "First" }]);
    const destroyed: string[] = [];
    let componentRenderCount = 0;
    let list!: HTMLUListElement;

    const Row = $cmpnt((props: { item: Item }) => {
      componentRenderCount++;
      const row = document.createElement("li");
      $insert(row, () => props.item.label);
      onDestroy(() => destroyed.push(props.item.id));
      return row;
    });

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => Row({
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

    const originalRow = list.firstElementChild;
    expect(list.textContent).toBe("First");
    expect(componentRenderCount).toBe(1);

    items.value = [{ id: "first", label: "Replacement" }];

    expect(list.firstElementChild).toBe(originalRow);
    expect(list.textContent).toBe("Replacement");
    expect(componentRenderCount).toBe(1);
    expect(destroyed).toEqual([]);

    items.value = [];

    expect(list.children).toHaveLength(0);
    expect(destroyed).toEqual(["first"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["first"]);
  });

  it("disposes stable row Owners when raw HTML replaces the list contents", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "first", label: "First" }]);
    const destroyed: string[] = [];
    let list!: HTMLUListElement;

    const Row = $cmpnt((props: { row: Item }) => {
      const row = document.createElement("li");
      row.textContent = props.row.label;
      onDestroy(() => destroyed.push(props.row.id));
      return row;
    });

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => Row({
            get row() {
              return item.value;
            },
          }),
          undefined,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    expect(list.textContent).toBe("First");
    expect(destroyed).toEqual([]);

    setDOMAttributeValue(list, "html", "<li>Replaced</li>");

    expect(list.innerHTML).toBe("<li>Replaced</li>");
    expect(destroyed).toEqual(["first"]);

    items.value = [{ id: "second", label: "Second" }];
    expect(list.innerHTML).toBe("<li>Replaced</li>");
    expect(destroyed).toEqual(["first"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["first"]);
  });

  it("reuses keyed rows when items move and when an item object is replaced", () => {
    const container = document.createElement("div");
    const alphaItem = { id: "a", label: "Alpha" };
    const betaItem = { id: "b", label: "Beta" };
    const items = $state<Item[]>([alphaItem, betaItem]);
    const rows = new Map<string, HTMLLIElement>();
    const renderCounts = new Map<string, number>();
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
            renderCounts.set(id, (renderCounts.get(id) ?? 0) + 1);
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
    expect(renderCounts).toEqual(new Map([["a", 1], ["b", 1]]));

    items.value = [betaItem, alphaItem];

    expect([...list.querySelectorAll("li")]).toEqual([beta, alpha]);
    expect(list.textContent).toBe("BetaAlpha");
    expect(renderCounts).toEqual(new Map([["a", 1], ["b", 1]]));
    expect(destroyed).toEqual([]);

    items.value = [
      { id: "b", label: "Beta updated" },
      { id: "a", label: "Alpha updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([beta, alpha]);
    expect(list.textContent).toBe("Beta updatedAlpha updated");
    expect(renderCounts).toEqual(new Map([["a", 2], ["b", 2]]));

    items.value = [{ id: "a", label: "Alpha updated" }];

    expect([...list.querySelectorAll("li")]).toEqual([alpha]);
    expect(destroyed).toEqual(["b"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["b", "a"]);
  });

  it("uses the ordered-subsequence fast path for keyed filtering and falls back for reorders", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
      { id: "d", label: "Delta" },
      { id: "e", label: "Epsilon" },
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
            const row = document.createElement("li");
            rows.set(item.value.id, row);
            $insert(row, () => item.value.label);
            onDestroy(() => destroyed.push(item.value.id));
            return row;
          },
          (item) => item.id,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    const a = rows.get("a")!;
    const b = rows.get("b")!;
    const c = rows.get("c")!;
    const d = rows.get("d")!;
    const e = rows.get("e")!;

    items.value = [
      { id: "a", label: "Alpha" },
      { id: "c", label: "Gamma filtered" },
      { id: "e", label: "Epsilon" },
    ];

    expect([...list.children]).toEqual([a, c, e]);
    expect(list.textContent).toBe("AlphaGamma filteredEpsilon");
    expect(list.contains(b)).toBe(false);
    expect(list.contains(d)).toBe(false);
    expect(new Set(destroyed)).toEqual(new Set(["b", "d"]));

    // Extending the same keyed prefix is a pure append: existing row nodes and
    // their Owners must survive while only the new tail row is created.
    items.value = [
      { id: "a", label: "Alpha" },
      { id: "c", label: "Gamma filtered" },
      { id: "e", label: "Epsilon" },
      { id: "f", label: "Zeta" },
    ];

    const f = rows.get("f")!;
    expect([...list.children]).toEqual([a, c, e, f]);
    expect(list.textContent).toBe("AlphaGamma filteredEpsilonZeta");
    expect(new Set(destroyed)).toEqual(new Set(["b", "d"]));

    // This order cannot be retained as a subsequence. It must fall back to
    // keyed identity matching and keep both surviving row Owners.
    items.value = [
      { id: "e", label: "Epsilon moved" },
      { id: "a", label: "Alpha moved" },
    ];

    expect([...list.children]).toEqual([e, a]);
    expect(list.textContent).toBe("Epsilon movedAlpha moved");
    expect(new Set(destroyed)).toEqual(new Set(["b", "c", "d", "f"]));

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(new Set(destroyed)).toEqual(new Set(["a", "b", "c", "d", "e", "f"]));
  });

  it("keeps keyed row identity aligned with list-owned key buffers", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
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
            const row = document.createElement("li");
            rows.set(item.value.id, row);
            $insert(row, () => item.value.label);
            onDestroy(() => destroyed.push(item.value.id));
            return row;
          },
          (item) => item.id,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;
    const gamma = rows.get("c")!;

    items.value = [
      { id: "c", label: "Gamma updated" },
      { id: "a", label: "Alpha updated" },
      { id: "b", label: "Beta updated" },
    ];

    expect([...list.children]).toEqual([gamma, alpha, beta]);
    expect(list.textContent).toBe("Gamma updatedAlpha updatedBeta updated");
    expect(destroyed).toEqual([]);

    items.value = [
      { id: "c", label: "Gamma updated again" },
      { id: "x", label: "New X" },
      { id: "b", label: "Beta updated again" },
    ];

    const x = rows.get("x")!;
    expect([...list.children]).toEqual([gamma, x, beta]);
    expect(list.textContent).toBe("Gamma updated againNew XBeta updated again");
    expect(destroyed).toEqual(["a"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(new Set(destroyed)).toEqual(new Set(["a", "b", "c", "x"]));
  });

  it("does not rescan a removed $for row after its row Owner has disposed", () => {
    const container = document.createElement("div");
    const firstItem = { id: "first", label: "First" };
    const secondItem = { id: "second", label: "Second" };
    const items = $state([firstItem, secondItem]);
    const destroyed: string[] = [];
    const rows = new Map<string, HTMLLIElement>();
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item) => {
            const row = document.createElement("li");
            rows.set(item.value.id, row);
            $insert(row, () => item.value.label);
            onDestroy(() => destroyed.push(item.value.id));
            return row;
          },
          (item) => item.id,
        ),
      );
      return list;
    }, container);

    const removedRow = rows.get("first")!;
    const firstChildGetter = Object.getOwnPropertyDescriptor(Node.prototype, "firstChild")?.get;
    expect(firstChildGetter).toBeTypeOf("function");

    let firstChildReads = 0;
    Object.defineProperty(removedRow, "firstChild", {
      configurable: true,
      get() {
        firstChildReads++;
        return firstChildGetter!.call(removedRow);
      },
    });

    items.value = [secondItem];

    expect(list.textContent).toBe("Second");
    expect(destroyed).toEqual(["first"]);
    expect(firstChildReads).toBe(0);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["first", "second"]);
  });

});
