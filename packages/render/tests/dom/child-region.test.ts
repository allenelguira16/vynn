// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import {
  insertInitialChildRegionNodes,
  reconcileChildRegionNodes,
  type ChildRegionOperations,
} from "../../src/dom/child-region";

function createOperations(): ChildRegionOperations {
  return {
    getParent: (node) => node.parentNode,
    getNextSibling: (node) => node.nextSibling,
    insertBefore: (parent, node, before) => parent.insertBefore(node, before),
    remove: (node) => node.parentNode?.removeChild(node),
  };
}

describe("dom/child-region.ts", () => {
  it("fills missing hydration nodes without moving claimed nodes", () => {
    const parent = document.createElement("div");
    const first = document.createElement("span");
    const inserted = document.createElement("b");
    const last = document.createElement("strong");
    const slot = document.createTextNode("");

    parent.append(first, last, slot);
    insertInitialChildRegionNodes(
      parent,
      [first, inserted, last],
      slot,
      createOperations(),
    );

    expect([...parent.childNodes]).toEqual([first, inserted, last, slot]);
    expect(first.parentNode).toBe(parent);
    expect(last.parentNode).toBe(parent);
  });

  it("reorders reused nodes without replacing their identity", () => {
    const parent = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    const slot = document.createTextNode("");

    parent.append(first, second, slot);
    reconcileChildRegionNodes(
      parent,
      [first, second],
      [second, first],
      slot,
      false,
      createOperations(),
    );

    expect([...parent.childNodes]).toEqual([second, first, slot]);
    expect(parent.childNodes[0]).toBe(second);
    expect(parent.childNodes[1]).toBe(first);
  });

  it("keeps adjacent slots separated by the previous right boundary", () => {
    const parent = document.createElement("div");
    const oldOutput = document.createElement("span");
    const nextSlotOutput = document.createElement("strong");
    const slotAnchor = document.createTextNode("");

    parent.append(oldOutput, nextSlotOutput, slotAnchor);
    reconcileChildRegionNodes(
      parent,
      [oldOutput],
      [document.createElement("b")],
      null,
      false,
      createOperations(),
    );

    expect([...parent.childNodes].map((node) => node.nodeName)).toEqual([
      "B",
      "STRONG",
      "#text",
    ]);
  });

  it("removes obsolete nodes through the supplied lifecycle callback", () => {
    const parent = document.createElement("div");
    const previous = document.createElement("span");
    const retained = document.createElement("strong");
    const next = document.createElement("b");
    const slot = document.createTextNode("");
    const remove = vi.fn((node: Node) => node.parentNode?.removeChild(node));

    parent.append(previous, retained, slot);
    reconcileChildRegionNodes(
      parent,
      [previous, retained],
      [retained, next],
      slot,
      false,
      {
        ...createOperations(),
        remove,
      },
    );

    expect([...parent.childNodes]).toEqual([retained, next, slot]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(previous);
  });

  it("inserts a fresh first render before a live template anchor", () => {
    const parent = document.createElement("div");
    const slot = document.createTextNode("");
    const first = document.createElement("span");
    const second = document.createElement("strong");

    parent.append(slot);
    reconcileChildRegionNodes(
      parent,
      [],
      [first, second],
      slot,
      false,
      createOperations(),
    );

    expect([...parent.childNodes]).toEqual([first, second, slot]);
  });

  it("does not claim a detached anchor as a slot boundary", () => {
    const parent = document.createElement("div");
    const detachedAnchor = document.createTextNode("");
    const first = document.createElement("span");

    reconcileChildRegionNodes(
      parent,
      [],
      [first],
      detachedAnchor,
      false,
      createOperations(),
    );

    expect([...parent.childNodes]).toEqual([first]);
  });
});
