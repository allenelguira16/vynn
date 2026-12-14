// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { getOwner } from "../../src/life-cycle/owner";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $for } from "../../src/render/$for";
import { $insert } from "../../src/render/$insert";
import { registerNodeRange, reconcileRenderedNodes } from "../../src/render/node-range";
import { disposeNodeOwners, hasRegisteredNodeCleanup, registerNodeCleanup, unregisterNodeCleanup } from "../../src/render/$cmpnt.util";
import { $state } from "../../src/reactivity/state";

describe("render accessor lifecycle and insertion", () => {
  it("does not retain a structural-child marker for detached render generations", () => {
    const container = document.createElement("div");
    let parentHadStructuralChildren = true;

    const unmount = renderToDOM(() => {
      const root = document.createElement("main");
      const owner = getOwner();
      if (!owner) throw new Error("Expected an active root Owner.");

      $insert(root, () => "rendered text");
      parentHadStructuralChildren = owner.hasLifecycleChildren === true;
      return root;
    }, container);

    expect(parentHadStructuralChildren).toBe(false);
    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("updates an accessor through its parent without adding boundary markers", () => {
    const container = document.createElement("div");
    const value = $state("Before");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => value.value);
      return root;
    }, container);

    const text = root.firstChild;
    expect(root.childNodes).toHaveLength(1);
    expect(root.textContent).toBe("Before");

    value.value = "After";

    expect(root.childNodes).toHaveLength(1);
    expect(root.textContent).toBe("After");
    expect(root.firstChild).toBe(text);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("disposes component Owners when the parent replaces accessor output", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const destroyed: string[] = [];
    const Child = $cmpnt(() => {
      onDestroy(() => destroyed.push("child"));
      return document.createElement("span");
    });
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(
        root,
        () => visible.value
          ? Child()
          : document.createTextNode("Hidden content"),
      );
      return root;
    }, container);

    expect(root.querySelector("span")).not.toBeNull();
    expect(destroyed).toEqual([]);

    visible.value = false;

    expect(root.querySelector("span")).toBeNull();
    expect(root.textContent).toBe("Hidden content");
    expect(destroyed).toEqual(["child"]);

    unmount();
    expect(root.childNodes).toHaveLength(0);
    expect(destroyed).toEqual(["child"]);
  });

  it("tracks accessor changes before the root is committed", () => {
    const container = document.createElement("div");
    const value = $state("Initial");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      $insert(root, () => value.value);
      value.value = "Latest";
      return root;
    }, container);

    expect(root.textContent).toBe("Latest");
    expect(root.childNodes).toHaveLength(1);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("keeps keyed row nodes stable across append and tail removal", () => {
    const container = document.createElement("div");
    const items = $state([{ id: "a" }, { id: "b" }]);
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
              const id = item.value.id;
              const row = document.createElement("li");
              row.textContent = id;
              rows.set(id, row);
              onDestroy(() => destroyed.push(id));
              return row;
            },
            (item) => item.id,
          ),
      );
      return list;
    }, container);

    const first = rows.get("a")!;
    const second = rows.get("b")!;

    items.value = [...items.value, { id: "c" }];
    const third = rows.get("c")!;

    expect([...list.querySelectorAll("li")]).toEqual([first, second, third]);
    expect(destroyed).toEqual([]);

    items.value = items.value.slice(0, 2);

    expect([...list.querySelectorAll("li")]).toEqual([first, second]);
    expect(destroyed).toEqual(["c"]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(destroyed.sort()).toEqual(["a", "b", "c"]);
  });

  it("falls back to full reconciliation when a retained node was detached externally", () => {
    const container = document.createElement("div");
    const items = $state([{ id: "a" }, { id: "b" }]);
    const rows = new Map<string, HTMLLIElement>();
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () =>
          $for(
            () => items.value,
            (item) => {
              const id = item.value.id;
              const row = document.createElement("li");
              row.textContent = id;
              rows.set(id, row);
              return row;
            },
            (item) => item.id,
          ),
      );
      return list;
    }, container);

    const first = rows.get("a")!;
    const second = rows.get("b")!;
    first.remove();

    items.value = [...items.value, { id: "c" }];

    expect([...list.querySelectorAll("li")]).toEqual([
      first,
      second,
      rows.get("c")!,
    ]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });


  it("preserves registered multi-node ranges during append and tail removal", () => {
    const parent = document.createElement("div");
    const before = document.createTextNode("anchor");
    const fragment = document.createDocumentFragment();
    const start = document.createComment("lazy-start");
    const content = document.createElement("span");
    const end = document.createComment("lazy-end");
    const appended = document.createElement("strong");

    fragment.append(start, content, end, appended);
    parent.appendChild(before);
    registerNodeRange(start, end);

    reconcileRenderedNodes(parent, [], [start, content, end], before);
    expect([...parent.childNodes]).toEqual([start, content, end, before]);

    reconcileRenderedNodes(parent, [start, content, end], [start, content, end, appended], before);
    expect([...parent.childNodes]).toEqual([start, content, end, appended, before]);

    reconcileRenderedNodes(parent, [start, content, end, appended], [start, content, end], before);
    expect([...parent.childNodes]).toEqual([start, content, end, before]);
  });


  it("fast-paths prefix insertion and removal while preserving retained nodes", () => {
    const parent = document.createElement("div");
    const anchor = document.createTextNode("anchor");
    const first = document.createElement("span");
    const second = document.createElement("span");
    const prepended = document.createElement("b");

    first.textContent = "first";
    second.textContent = "second";
    prepended.textContent = "new";
    parent.append(first, second, anchor);

    reconcileRenderedNodes(parent, [first, second], [prepended, first, second], anchor);
    expect([...parent.childNodes]).toEqual([prepended, first, second, anchor]);

    reconcileRenderedNodes(parent, [prepended, first, second], [first, second], anchor);
    expect([...parent.childNodes]).toEqual([first, second, anchor]);
  });


  it("falls back when a prefix-removal boundary splits a registered range", () => {
    const parent = document.createElement("div");
    const start = document.createComment("lazy-start");
    const content = document.createElement("span");
    const end = document.createComment("lazy-end");
    const tail = document.createElement("strong");

    parent.append(start, content, end, tail);
    registerNodeRange(start, end);

    reconcileRenderedNodes(parent, [start, content, end, tail], [content, end, tail]);

    expect([...parent.childNodes]).toEqual([content, end, tail]);
  });


  it("still disposes lifecycle metadata registered directly on a leaf node", () => {
    const text = document.createTextNode("owned text");
    let cleaned = false;
    registerNodeCleanup(text, () => {
      cleaned = true;
    });

    disposeNodeOwners(text);

    expect(cleaned).toBe(true);
  });


  it("cleans nested slots once when their owning DOM subtree is unmounted", () => {
    const container = document.createElement("div");
    const destroyed: string[] = [];
    let outer!: HTMLElement;

    const unmount = renderToDOM(() => {
      outer = document.createElement("main");
      const middle = document.createElement("section");
      const inner = document.createElement("span");

      onDestroy(() => destroyed.push("inner"));
      $insert(middle, inner);

      onDestroy(() => destroyed.push("middle"));
      $insert(outer, middle);

      return outer;
    }, container);

    expect(container.contains(outer)).toBe(true);
    expect(outer.querySelector("section span")).not.toBeNull();
    expect(destroyed).toEqual([]);

    unmount();

    expect(container.childNodes).toHaveLength(0);
    expect(destroyed.sort()).toEqual(["inner", "middle"]);
  });


  it("retains shared node-cleanup registration until the final callback is removed", () => {
    const anchor = document.createComment("slot");
    let calls = 0;
    const first = () => calls++;
    const second = () => calls++;

    registerNodeCleanup(anchor, first);
    registerNodeCleanup(anchor, second);

    unregisterNodeCleanup(anchor, first);
    expect(hasRegisteredNodeCleanup(anchor)).toBe(true);

    unregisterNodeCleanup(anchor, second);
    expect(hasRegisteredNodeCleanup(anchor)).toBe(false);
    expect(calls).toBe(0);
  });

});
