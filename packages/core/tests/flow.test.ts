/** @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { $cmpnt } from "../src/render/component";
import { $for, $if } from "../src/render/flow";
import { $insert } from "../src/render/insert";
import { $state } from "../src/reactivity/state";
import { $store } from "../src/reactivity/store";

describe("conditional and keyed range rendering", () => {
  it("switches conditional content and disposes the previous branch", () => {
    const target = document.createElement("main");
    const visible = $state(true);
    const destroyed: string[] = [];

    const Child = $cmpnt(() => {
      onDestroy(() => { destroyed.push("child"); });
      const node = document.createElement("span");
      node.textContent = "shown";
      return node;
    });

    const App = () => {
      const section = document.createElement("section");
      $insert(section, () => $if(
        () => visible.value,
        () => Child(),
        () => document.createTextNode("hidden")
      ));
      return section;
    };

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("shown");
    expect(destroyed).toEqual([]);

    visible.value = false;

    expect(target.textContent).toBe("hidden");
    expect(destroyed).toEqual(["child"]);

    dispose();
    expect(target.childNodes).toHaveLength(0);
  });

  it("keeps inactive conditional branches alive when keepAlive is enabled", () => {
    const target = document.createElement("main");
    const visible = $state(true);
    const destroyed: string[] = [];
    let original: HTMLSpanElement | undefined;

    const Child = $cmpnt(() => {
      onDestroy(() => { destroyed.push("child"); });
      original = document.createElement("span");
      original.textContent = "preserved";
      return original;
    });

    const App = () => {
      const section = document.createElement("section");
      $insert(section, () => $if(
        () => visible.value,
        () => Child(),
        undefined,
        { keepAlive: true }
      ));
      return section;
    };

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("preserved");
    visible.value = false;
    expect(target.textContent).toBe("");
    expect(destroyed).toEqual([]);

    visible.value = true;
    expect(target.querySelector("span")).toBe(original);
    expect(target.textContent).toBe("preserved");
    expect(destroyed).toEqual([]);

    dispose();
    expect(destroyed).toEqual(["child"]);
    expect(target.childNodes).toHaveLength(0);
  });

  it("preserves non-boolean falsy values for short-circuit conditions", () => {
    const target = document.createElement("main");
    const value = $state<string | number | boolean>(0);

    const App = () => {
      const section = document.createElement("section");
      $insert(section, () => $if(
        () => value.value,
        () => document.createTextNode("shown")
      ));
      return section;
    };

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("0");

    value.value = false;
    expect(target.textContent).toBe("");

    value.value = 7;
    expect(target.textContent).toBe("shown");

    dispose();
  });

  it("reuses keyed rows while moving them and updating their data and index", () => {
    type Item = { id: string; label: string };
    const target = document.createElement("main");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" }
    ]);
    const rows = new Map<string, HTMLLIElement>();
    let list!: HTMLUListElement;
    let rowCreates = 0;

    const App = () => {
      list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item, index) => {
          let row = rows.get(item.id);

          if (!row) {
            row = document.createElement("li");
            rows.set(item.id, row);
            rowCreates++;
            $insert(row, () => item.label + ":" + index.value);
          }

          return row;
        },
        item => item.id
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;

    expect(Array.from(list.children)).toEqual([alpha, beta]);
    expect(list.textContent).toBe("Alpha:0Beta:1");

    items.value = [
      { id: "b", label: "Beta updated" },
      { id: "a", label: "Alpha updated" }
    ];

    expect(Array.from(list.children)).toEqual([beta, alpha]);
    expect(list.textContent).toBe("Beta updated:0Alpha updated:1");
    expect(rowCreates).toBe(2);

    items.value = [{ id: "a", label: "Alpha final" }];

    expect(Array.from(list.children)).toEqual([alpha]);
    expect(list.textContent).toBe("Alpha final:0");
    expect(rowCreates).toBe(2);

    dispose();
    expect(target.childNodes).toHaveLength(0);
  });

  it("updates same-order keyed rows without recreating or moving their DOM", () => {
    const target = document.createElement("main");
    const items = $state([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" }
    ]);
    const rows = new Map<string, HTMLLIElement>();
    const destroyed: string[] = [];
    let creates = 0;
    let list!: HTMLUListElement;

    const App = () => {
      list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item: { id: string; label: string }) => {
          const row = document.createElement("li");
          rows.set(item.id, row);
          creates++;
          onDestroy(() => destroyed.push(item.id));
          $insert(row, () => item.label);
          return row;
        },
        item => item.id,
        false,
        true,
        false
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;
    const insertBefore = vi.spyOn(list, "insertBefore");

    items.value = [
      { id: "a", label: "Alpha updated" },
      { id: "b", label: "Beta updated" }
    ];

    expect(Array.from(list.children)).toEqual([alpha, beta]);
    expect(list.textContent).toBe("Alpha updatedBeta updated");
    expect(creates).toBe(2);
    expect(destroyed).toEqual([]);
    expect(insertBefore).not.toHaveBeenCalled();

    // Reusing the stable output array may skip reconciliation only while
    // every node remains in its expected live position.
    list.removeChild(alpha);
    items.value = [
      { id: "a", label: "Alpha restored" },
      { id: "b", label: "Beta restored" }
    ];

    expect(Array.from(list.children)).toEqual([alpha, beta]);
    expect(list.textContent).toBe("Alpha restoredBeta restored");
    expect(insertBefore).toHaveBeenCalledTimes(1);

    dispose();
    expect(destroyed).toEqual(["b", "a"]);
  });

  it("disposes the previous dynamic row subtree when a keyed row is rebuilt", () => {
    const target = document.createElement("main");
    const items = $state([{ id: "a", label: "Alpha" }]);
    const destroyed: string[] = [];
    const rows: HTMLLIElement[] = [];

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        item => {
          const label = item.label;
          const row = document.createElement("li");
          rows.push(row);
          onDestroy(() => { destroyed.push(label); });
          $insert(row, () => item.label);
          return row;
        },
        item => item.id
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const first = rows[0]!;
    expect(target.textContent).toBe("Alpha");

    items.value = [{ id: "a", label: "Beta" }];
    const second = rows[1]!;
    expect(second).not.toBe(first);
    expect(target.textContent).toBe("Beta");
    expect(destroyed).toEqual(["Alpha"]);

    items.value = [{ id: "a", label: "Gamma" }];
    expect(target.textContent).toBe("Gamma");
    expect(destroyed).toEqual(["Alpha", "Beta"]);

    dispose();
    expect(destroyed).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(target.childNodes).toHaveLength(0);
  });

  it("distinguishes negative zero and positive zero as list keys", () => {
    const target = document.createElement("main");
    const items = $state<number[]>([-0]);
    const rows: HTMLLIElement[] = [];
    const destroyed: number[] = [];

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        item => {
          const row = document.createElement("li");
          rows.push(row);
          onDestroy(() => { destroyed.push(item); });
          return row;
        },
        item => item
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const negative = rows[0]!;

    items.value = [0];

    const positive = rows[1]!;
    expect(positive).not.toBe(negative);
    expect(destroyed).toEqual([-0]);

    dispose();
    expect(destroyed).toEqual([-0, 0]);
  });

  it("evaluates each keyed selector once while checking stable row order", () => {
    type Item = { id: string; label: string };
    const target = document.createElement("main");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" }
    ]);
    const keyScope = $state("first");
    const getKey = vi.fn((item: Item) => `${item.id}:${keyScope.value}`);
    const rows: HTMLLIElement[] = [];
    let list!: HTMLUListElement;

    const App = () => {
      list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item: Item) => {
          const row = document.createElement("li");
          rows.push(row);
          $insert(row, () => item.label);
          return row;
        },
        getKey,
        false,
        true,
        false
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const alpha = rows[0]!;
    const beta = rows[1]!;
    expect(getKey).toHaveBeenCalledTimes(2);

    // Replacing only the list array still evaluates each key exactly once,
    // while preserving every row instance when item references are unchanged.
    items.value = [...items.value];

    expect(getKey).toHaveBeenCalledTimes(4);
    expect(Array.from(list.children)).toEqual([alpha, beta]);
    expect(rows).toHaveLength(2);

    items.value = [
      { id: "a", label: "Alpha updated" },
      { id: "b", label: "Beta updated" }
    ];

    expect(getKey).toHaveBeenCalledTimes(6);
    expect(Array.from(list.children)).toEqual([alpha, beta]);
    expect(list.textContent).toBe("Alpha updatedBeta updated");
    expect(rows).toHaveLength(2);

    items.value = [
      { id: "b", label: "Beta reordered" },
      { id: "a", label: "Alpha reordered" }
    ];

    expect(getKey).toHaveBeenCalledTimes(8);
    expect(Array.from(list.children)).toEqual([beta, alpha]);
    expect(list.textContent).toBe("Beta reorderedAlpha reordered");
    expect(rows).toHaveLength(2);

    // Key selectors remain reactive dependencies even on the no-allocation
    // same-order path. Changing this scope invalidates every row identity.
    keyScope.value = "second";

    expect(getKey).toHaveBeenCalledTimes(10);
    expect(rows).toHaveLength(4);
    expect(Array.from(list.children)).toEqual(rows.slice(2));

    dispose();
  });

  it("rebuilds a keyed primitive row when its value changes without changing its key", () => {
    const target = document.createElement("main");
    const values = $state([1]);
    const rows: HTMLLIElement[] = [];
    const list = document.createElement("ul");

    $insert(list, () => $for(
      () => values.value,
      item => {
        const row = document.createElement("li");
        rows.push(row);
        $insert(row, () => String(item));
        return row;
      },
      () => "stable",
      false,
      true,
      false
    ));

    const dispose = renderToDOM(() => list, target);
    const first = rows[0]!;

    values.value = [2];

    expect(rows).toHaveLength(2);
    expect(rows[1]).not.toBe(first);
    expect(list.textContent).toBe("2");

    dispose();
  });

  it("passes direct keyed items and tracks nested $store properties", () => {
    const target = document.createElement("main");
    const items = $store([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" }
    ]);
    const rows = new Map<string, HTMLLIElement>();
    let list!: HTMLUListElement;

    const App = () => {
      list = document.createElement("ul");
      $insert(list, () => $for(
        () => items,
        item => {
          const row = document.createElement("li");
          rows.set(item.id, row);
          $insert(row, () => item.label);
          return row;
        },
        item => item.id,
        false,
        true,
        false
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    const alpha = rows.get("a")!;
    const beta = rows.get("b")!;

    items[0]!.label = "Alpha mutated";
    expect(alpha.textContent).toBe("Alpha mutated");
    expect(Array.from(list.children)).toEqual([alpha, beta]);

    items[0] = { id: "a", label: "Alpha replaced" };
    expect(alpha.textContent).toBe("Alpha replaced");
    expect(Array.from(list.children)).toEqual([alpha, beta]);

    dispose();
  });

  it("warns once when an unkeyed list requests missing-key diagnostics", () => {
    const target = document.createElement("main");
    const items = $state([1, 2]);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        item => document.createTextNode(String(item)),
        undefined,
        true
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);

    expect(warning).toHaveBeenCalledTimes(1);
    items.value = [3, 4, 5];
    expect(warning).toHaveBeenCalledTimes(1);

    dispose();
    warning.mockRestore();
  });
});
