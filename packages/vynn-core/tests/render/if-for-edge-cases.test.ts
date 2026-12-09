// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $for, isEqual } from "../../src/render/$for";
import { $insert } from "../../src/render/$insert";
import { $state } from "../../src/reactivity/state";

type Item = { id: string; label: string };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("render/$for.ts reconciliation edge cases", () => {
  it("updates reactive row indexes when keyed items move", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const rows = new Map<string, HTMLLIElement>();
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");

      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item, index) => {
              const id = item.id;
              let row = rows.get(id);

              if (!row) {
                row = document.createElement("li");
                rows.set(id, row);
                $insert(row, () => item.label + ":" + index.value);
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

    items.value = [
      { id: "b", label: "Beta" },
      { id: "a", label: "Alpha" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([beta, alpha]);
    expect(beta.textContent).toBe("Beta:0");
    expect(alpha.textContent).toBe("Alpha:1");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("matches duplicate keys deterministically in their original order", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([
      { id: "same", label: "First" },
      { id: "same", label: "Second" },
    ]);
    const rows: HTMLLIElement[] = [];
    let list!: HTMLUListElement;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");

      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item) => {
              const row = document.createElement("li");
              rows.push(row);
              $insert(row, () => item.label);
              return row;
            },
            (item) => item.id,
          ),
      );

      return list;
    }, container);

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("Duplicate key detected"),
    );

    const first = rows[0]!;
    const second = rows[1]!;

    items.value = [
      { id: "same", label: "First updated" },
      { id: "same", label: "Second updated" },
    ];

    expect([...list.querySelectorAll("li")]).toEqual([first, second]);
    expect(first.textContent).toBe("First updated");
    expect(second.textContent).toBe("Second updated");
    expect(rows).toHaveLength(2);

    unmount();
  });

  it("recreates a row when its key changes and disposes the old owner", () => {
    const container = document.createElement("div");
    const items = $state<Item[]>([{ id: "before", label: "Before" }]);
    const rows = new Map<string, HTMLLIElement>();
    const destroyed: string[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");

      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item) => {
              const id = item.id;
              const row = document.createElement("li");
              rows.set(id, row);
              $insert(row, () => item.label);
              onDestroy(() => destroyed.push(id));
              return row;
            },
            (item) => item.id,
          ),
      );

      return list;
    }, container);

    const previousRow = rows.get("before")!;

    items.value = [{ id: "after", label: "After" }];

    const nextRow = rows.get("after")!;
    expect(nextRow).not.toBe(previousRow);
    expect(list.firstElementChild).toBe(nextRow);
    expect(previousRow.parentNode).toBeNull();
    expect(destroyed).toEqual(["before"]);

    unmount();
    expect(destroyed).toEqual(["before", "after"]);
  });

  it("recreates a keyed primitive row when its value changes under the same key", () => {
    const container = document.createElement("div");
    const items = $state([1]);
    const rows: HTMLLIElement[] = [];
    const destroyed: number[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        item => {
          const row = document.createElement("li");
          rows.push(row);
          onDestroy(() => destroyed.push(item));
          row.textContent = String(item);
          return row;
        },
        () => "stable"
      ));
      return list;
    }, container);

    const first = rows[0]!;
    items.value = [2];

    expect(rows).toHaveLength(2);
    expect(rows[1]).not.toBe(first);
    expect(list.textContent).toBe("2");
    expect(destroyed).toEqual([1]);

    unmount();
    expect(destroyed).toEqual([1, 2]);
  });

  it("treats negative zero and positive zero as distinct keys", () => {
    const container = document.createElement("div");
    const items = $state<number[]>([-0]);
    const rows: HTMLLIElement[] = [];
    const destroyed: number[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");

      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item) => {
              const row = document.createElement("li");
              rows.push(row);
              onDestroy(() => destroyed.push(item));
              return row;
            },
            (item) => item,
          ),
      );

      return list;
    }, container);

    const negativeZeroRow = rows[0]!;

    items.value = [0];

    const positiveZeroRow = rows[1]!;
    expect(positiveZeroRow).not.toBe(negativeZeroRow);
    expect(list.firstElementChild).toBe(positiveZeroRow);
    expect(destroyed).toEqual([-0]);

    unmount();
    expect(destroyed).toEqual([-0, 0]);
  });

describe("render/$for.ts equality", () => {
  it("compares primitive, date, and regular expression values", () => {
    expect(isEqual(1, 1)).toBe(true);
    expect(isEqual(1, "1")).toBe(false);
    expect(isEqual(null, {})).toBe(false);
    expect(isEqual({}, null)).toBe(false);
    expect(isEqual(new Date(0), new Date(0))).toBe(true);
    expect(isEqual(new Date(0), new Date(1))).toBe(false);
    expect(isEqual(/vynn/gi, /vynn/gi)).toBe(true);
    expect(isEqual(/vynn/g, /vynn/i)).toBe(false);
  });

  it("compares maps and sets by their nested values", () => {
    expect(isEqual(new Map([["a", { count: 1 }]]), new Map([["a", { count: 1 }]]))).toBe(true);
    expect(isEqual(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
    expect(isEqual(new Map([["a", 1]]), new Map([["b", 1]]))).toBe(false);
    expect(isEqual(new Map([["a", 1]]), new Map([["a", 1], ["b", 2]]))).toBe(false);

    expect(isEqual(new Set([{ id: 1 }, { id: 2 }]), new Set([{ id: 2 }, { id: 1 }]))).toBe(true);
    expect(isEqual(new Set([1, 2]), new Set([1, 3]))).toBe(false);
    expect(isEqual(new Set([1]), new Set([1, 2]))).toBe(false);
  });

  it("compares arrays and objects recursively, including symbol keys", () => {
    const key = Symbol("metadata");
    const first = { values: [1, { nested: true }], [key]: "same" };
    const second = { values: [1, { nested: true }], [key]: "same" };

    expect(isEqual(first, second)).toBe(true);
    expect(isEqual(first, { values: [1], [key]: "same" })).toBe(false);
    expect(isEqual(first, { values: [1, { nested: true }] })).toBe(false);
    expect(isEqual([1, 2], [1, 2])).toBe(true);
    expect(isEqual([1, 2], [1, 3])).toBe(false);
    expect(isEqual([1], [1, 2])).toBe(false);
    expect(isEqual([1], { 0: 1, length: 1 })).toBe(false);
  });
});

});
