// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import {
  collectManagedRangeNodes,
  createManagedRange,
  reconcileManagedRangeNodes,
  getManagedRangeEnd,
  moveManagedRange,
  registerManagedRange,
  removeManagedRange,
} from "../../src/dom/managed-range";

describe("dom/managed-range.ts", () => {
  it("exposes stable boundaries and operations through a managed range handle", () => {
    const source = document.createElement("div");
    const destination = document.createDocumentFragment();
    const start = document.createTextNode("");
    const content = document.createElement("span");
    const end = document.createTextNode("");

    source.append(start, content, end);
    const range = createManagedRange(start, end);

    expect(range.start).toBe(start);
    expect(range.end).toBe(end);
    expect(range.getParent()).toBe(source);
    expect(range.collect()).toEqual([start, content, end]);

    expect(range.moveTo(destination)).toBe(true);
    expect(range.getParent()).toBe(destination);
    expect(range.collect()).toEqual([start, content, end]);

    const removed: Node[] = [];
    expect(range.remove((node) => {
      removed.push(node);
      node.parentNode?.removeChild(node);
    })).toBe(true);
    expect(removed).toEqual([start, content, end]);
    expect(range.getParent()).toBeNull();
  });

  it("reconciles a bounded range without moving already-correct nodes", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const claimed = document.createElement("span");
    const end = document.createTextNode("");
    const after = document.createElement("i");
    const added = document.createElement("strong");

    parent.append(start, claimed, end, after);
    registerManagedRange(start, end);

    const removed: Node[] = [];
    expect(
      reconcileManagedRangeNodes(
        parent,
        start,
        end,
        [claimed],
        [claimed, added],
        (_parent, node) => {
          removed.push(node);
          node.parentNode?.removeChild(node);
        },
      ),
    ).toBe(true);

    expect([...parent.childNodes]).toEqual([start, claimed, added, end, after]);
    expect(parent.childNodes[1]).toBe(claimed);
    expect(removed).toEqual([]);
  });

  it("removes obsolete and leftover nodes through the supplied callback", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const obsolete = document.createElement("span");
    const retained = document.createElement("strong");
    const leftover = document.createElement("b");
    const end = document.createTextNode("");
    const outside = document.createElement("i");

    parent.append(start, obsolete, retained, leftover, end, outside);
    registerManagedRange(start, end);

    const removed: Node[] = [];
    expect(
      reconcileManagedRangeNodes(
        parent,
        start,
        end,
        [obsolete],
        [retained],
        (_parent, node) => {
          removed.push(node);
          node.parentNode?.removeChild(node);
        },
      ),
    ).toBe(true);

    expect([...parent.childNodes]).toEqual([start, retained, end, outside]);
    expect(removed).toEqual([obsolete, leftover]);
  });

  it("uses the append fast path while preserving the existing range nodes", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const retained = document.createElement("span");
    const end = document.createTextNode("");
    const outside = document.createElement("i");
    const added = document.createElement("strong");
    parent.append(start, retained, end, outside);
    const range = createManagedRange(start, end);
    const remove = vi.fn((node: Node) => node.parentNode?.removeChild(node));

    expect(range.reconcile(parent, [retained], [retained, added], remove)).toBe(true);
    expect([...parent.childNodes]).toEqual([start, retained, added, end, outside]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("uses the tail-removal fast path for a retained prefix", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    const third = document.createElement("b");
    const end = document.createTextNode("");
    const outside = document.createElement("i");
    parent.append(start, first, second, third, end, outside);
    const range = createManagedRange(start, end);
    const removed: Node[] = [];

    expect(range.reconcile(parent, [first, second, third], [first], (_parent, node) => {
      removed.push(node);
      node.parentNode?.removeChild(node);
    })).toBe(true);

    expect(removed).toEqual([second, third]);
    expect([...parent.childNodes]).toEqual([start, first, end, outside]);
  });

  it("uses the head-removal fast path for a retained suffix", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    const third = document.createElement("b");
    const end = document.createTextNode("");
    const outside = document.createElement("i");
    parent.append(start, first, second, third, end, outside);
    const range = createManagedRange(start, end);
    const removed: Node[] = [];

    expect(range.reconcile(parent, [first, second, third], [third], (_parent, node) => {
      removed.push(node);
      node.parentNode?.removeChild(node);
    })).toBe(true);

    expect(removed).toEqual([first, second]);
    expect([...parent.childNodes]).toEqual([start, third, end, outside]);
  });

  it("falls back to general reconciliation when the live range has unexpected nodes", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const retained = document.createElement("span");
    const unexpected = document.createElement("b");
    const end = document.createTextNode("");
    parent.append(start, retained, unexpected, end);
    const range = createManagedRange(start, end);
    const removed: Node[] = [];

    expect(range.reconcile(parent, [retained], [retained], (_parent, node) => {
      removed.push(node);
      node.parentNode?.removeChild(node);
    })).toBe(true);

    expect(removed).toEqual([unexpected]);
    expect([...parent.childNodes]).toEqual([start, retained, end]);
  });

  it("does not mutate a range whose boundaries are not in the supplied parent", () => {
    const parent = document.createElement("div");
    const otherParent = document.createElement("div");
    const start = document.createTextNode("");
    const end = document.createTextNode("");
    const content = document.createElement("span");
    parent.append(content);
    otherParent.append(start, end);
    registerManagedRange(start, end);

    const remove = vi.fn();
    expect(
      reconcileManagedRangeNodes(parent, start, end, [], [content], remove),
    ).toBe(false);
    expect([...parent.childNodes]).toEqual([content]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("tracks and snapshots a complete range, including nested content", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const nestedStart = document.createTextNode("");
    const content = document.createElement("span");
    const nestedEnd = document.createTextNode("");
    const end = document.createTextNode("");

    parent.append(start, nestedStart, content, nestedEnd, end);
    registerManagedRange(start, end);
    registerManagedRange(nestedStart, nestedEnd);

    expect(getManagedRangeEnd(start)).toBe(end);
    expect(collectManagedRangeNodes(start)).toEqual([
      start,
      nestedStart,
      content,
      nestedEnd,
      end,
    ]);
    expect(collectManagedRangeNodes(nestedStart)).toEqual([
      nestedStart,
      content,
      nestedEnd,
    ]);
  });

  it("moves an entire range without changing node identity or order", () => {
    const source = document.createElement("div");
    const destination = document.createDocumentFragment();
    const start = document.createTextNode("");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    const end = document.createTextNode("");

    source.append(start, first, second, end);
    registerManagedRange(start, end);

    expect(moveManagedRange(start, end, destination)).toBe(true);
    expect(source.childNodes).toHaveLength(0);
    expect(destination.childNodes).toHaveLength(4);
    expect(destination.childNodes[0]).toBe(start);
    expect(destination.childNodes[1]).toBe(first);
    expect(destination.childNodes[2]).toBe(second);
    expect(destination.childNodes[3]).toBe(end);
  });

  it("refuses to move or remove a range whose boundaries are disconnected", () => {
    const firstParent = document.createElement("div");
    const secondParent = document.createElement("div");
    const destination = document.createDocumentFragment();
    const start = document.createTextNode("");
    const end = document.createTextNode("");

    firstParent.append(start);
    secondParent.append(end);
    registerManagedRange(start, end);

    expect(collectManagedRangeNodes(start)).toBeUndefined();
    expect(moveManagedRange(start, end, destination)).toBe(false);

    const remove = vi.fn();
    expect(removeManagedRange(start, end, remove)).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it("snapshots before removal so mutation cannot skip later siblings", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    const end = document.createTextNode("");

    parent.append(start, first, second, end);
    registerManagedRange(start, end);

    expect(
      removeManagedRange(start, end, (node) => node.parentNode?.removeChild(node)),
    ).toBe(true);
    expect(parent.childNodes).toHaveLength(0);
  });

  it("does not split a range when the insertion point is inside it", () => {
    const parent = document.createElement("div");
    const start = document.createTextNode("");
    const middle = document.createElement("span");
    const end = document.createTextNode("");
    const before = document.createElement("i");

    parent.append(start, middle, end, before);
    registerManagedRange(start, end);

    expect(moveManagedRange(start, end, parent, middle)).toBe(true);
    expect([...parent.childNodes]).toEqual([start, middle, end, before]);
  });
});
