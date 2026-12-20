// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { createOwner, disposeOwner } from "@vynn/reactivity";
import {
  disposeNodeOwners,
  hasRegisteredNodeCleanup,
  hasRegisteredOwnerNode,
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  markOwnerNodesForFastRemoval,
  registerNodeCleanup,
  registerOwnerNode,
  rootNodes,
  unregisterNodeCleanup,
  unregisterOwnerNode,
} from "@vynn/render";

describe("render owner node registry", () => {
  it("stores multiple slot cleanups on one node and releases them independently", () => {
    const node = document.createElement("div");
    const calls: string[] = [];
    const first = () => calls.push("first");
    const second = () => calls.push("second");
    const third = () => calls.push("third");

    registerNodeCleanup(node, first);
    registerNodeCleanup(node, second);
    registerNodeCleanup(node, third);
    registerNodeCleanup(node, second);

    expect(hasRegisteredNodeCleanup(node)).toBe(true);

    unregisterNodeCleanup(node, second);
    expect(hasRegisteredNodeCleanup(node)).toBe(true);

    unregisterNodeCleanup(node, first);
    expect(hasRegisteredNodeCleanup(node)).toBe(true);

    unregisterNodeCleanup(node, third);
    expect(hasRegisteredNodeCleanup(node)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("skips subtree traversal after a stable row Owner has disposed its nodes", () => {
    const owner = createOwner(null, { identity: false });
    const nested = createOwner(owner, { identity: false });
    const root = document.createElement("tr");
    const cell = document.createElement("td");
    root.append(cell);

    registerOwnerNode(root, owner);
    registerOwnerNode(cell, nested);
    markOwnerNodesForFastRemoval(owner);

    disposeOwner(owner);

    expect(owner.disposed).toBe(true);
    expect(nested.disposed).toBe(true);
    expect(hasRegisteredOwnerNode(root)).toBe(false);
    expect(hasRegisteredOwnerNode(cell)).toBe(false);

    const firstChild = vi.spyOn(root, "firstChild", "get");
    disposeNodeOwners(root);

    expect(firstChild).not.toHaveBeenCalled();
    expect(root.firstChild).toBe(cell);
  });

  it("stores and releases a single owner-node association", () => {
    const owner = createOwner(null, { identity: false });
    const node = document.createElement("div");

    registerOwnerNode(node, owner);

    expect(rootNodes.get(node)).toBe(owner);
    expect(hasRegisteredOwnerNode(node)).toBe(true);
    expect(hasRegisteredOwnerNodeInScope(node, owner)).toBe(true);
    expect(hasRegisteredOwnerNodeOutsideScope(node, owner)).toBe(false);

    unregisterOwnerNode(node, owner);

    expect(rootNodes.has(node)).toBe(false);
    expect(hasRegisteredOwnerNode(node)).toBe(false);

    disposeOwner(owner);
  });

  it("supports multiple nodes per owner and preserves the remaining association", () => {
    const owner = createOwner(null, { identity: false });
    const first = document.createElement("div");
    const second = document.createElement("span");

    registerOwnerNode(first, owner);
    registerOwnerNode(second, owner);

    expect(rootNodes.get(first)).toBe(owner);
    expect(rootNodes.get(second)).toBe(owner);

    unregisterOwnerNode(first, owner);

    expect(hasRegisteredOwnerNode(first)).toBe(false);
    expect(rootNodes.has(first)).toBe(false);
    expect(hasRegisteredOwnerNode(second)).toBe(true);
    expect(rootNodes.get(second)).toBe(owner);
    expect(hasRegisteredOwnerNodeInScope(second, owner)).toBe(true);

    unregisterOwnerNode(second, owner);

    expect(hasRegisteredOwnerNode(second)).toBe(false);
    expect(rootNodes.has(second)).toBe(false);

    disposeOwner(owner);
  });

  it("supports multiple owners for one node and restores the next root owner", () => {
    const firstOwner = createOwner(null, { identity: false });
    const secondOwner = createOwner(null, { identity: false });
    const thirdOwner = createOwner(null, { identity: false });
    const node = document.createElement("div");

    registerOwnerNode(node, firstOwner);
    registerOwnerNode(node, secondOwner);
    registerOwnerNode(node, thirdOwner);

    expect(rootNodes.get(node)).toBe(firstOwner);
    expect(hasRegisteredOwnerNodeInScope(node, secondOwner)).toBe(true);
    expect(hasRegisteredOwnerNodeOutsideScope(node, firstOwner)).toBe(true);

    unregisterOwnerNode(node, firstOwner);

    expect(rootNodes.get(node)).toBe(secondOwner);
    expect(hasRegisteredOwnerNodeInScope(node, firstOwner)).toBe(false);
    expect(hasRegisteredOwnerNodeInScope(node, secondOwner)).toBe(true);

    unregisterOwnerNode(node, secondOwner);

    expect(rootNodes.get(node)).toBe(thirdOwner);
    expect(hasRegisteredOwnerNodeInScope(node, thirdOwner)).toBe(true);

    unregisterOwnerNode(node, thirdOwner);

    expect(rootNodes.has(node)).toBe(false);
    expect(hasRegisteredOwnerNode(node)).toBe(false);

    disposeOwner(firstOwner);
    disposeOwner(secondOwner);
    disposeOwner(thirdOwner);
  });

  it("releases every registered node when its owner is disposed", () => {
    const owner = createOwner(null, { identity: false });
    const first = document.createElement("div");
    const second = document.createElement("span");

    registerOwnerNode(first, owner);
    registerOwnerNode(second, owner);

    disposeOwner(owner);

    expect(rootNodes.has(first)).toBe(false);
    expect(rootNodes.has(second)).toBe(false);
    expect(hasRegisteredOwnerNode(first)).toBe(false);
    expect(hasRegisteredOwnerNode(second)).toBe(false);
  });

  it("keeps a shared node registered when one owner is disposed", () => {
    const firstOwner = createOwner(null, { identity: false });
    const secondOwner = createOwner(null, { identity: false });
    const node = document.createElement("div");

    registerOwnerNode(node, firstOwner);
    registerOwnerNode(node, secondOwner);

    disposeOwner(firstOwner);

    expect(rootNodes.get(node)).toBe(secondOwner);
    expect(hasRegisteredOwnerNode(node)).toBe(true);
    expect(hasRegisteredOwnerNodeInScope(node, secondOwner)).toBe(true);

    disposeOwner(secondOwner);

    expect(rootNodes.has(node)).toBe(false);
    expect(hasRegisteredOwnerNode(node)).toBe(false);
  });
});
