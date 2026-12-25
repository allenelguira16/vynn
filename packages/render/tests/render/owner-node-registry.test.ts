// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { createOwner, disposeOwner } from "@vynn/reactivity";
import {
  hasRegisteredOwnerNode,
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  registerOwnerNode,
  rootNodes,
  unregisterOwnerNode,
  unregisterOwnerNodes,
} from "@vynn/render";

describe("render owner node registry", () => {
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

  it("supports structural owners that release node associations from their finalizer", () => {
    const owner = createOwner(null, { identity: false });
    const first = document.createElement("div");
    const second = document.createElement("span");

    registerOwnerNode(first, owner, false);
    registerOwnerNode(second, owner, false);

    expect(hasRegisteredOwnerNode(first)).toBe(true);
    expect(hasRegisteredOwnerNode(second)).toBe(true);
    expect(owner.cleanup1).toBeUndefined();
    expect(owner.cleanup2).toBeUndefined();
    expect(owner.cleanups).toBeUndefined();

    unregisterOwnerNodes(owner);

    expect(rootNodes.has(first)).toBe(false);
    expect(rootNodes.has(second)).toBe(false);
    expect(hasRegisteredOwnerNode(first)).toBe(false);
    expect(hasRegisteredOwnerNode(second)).toBe(false);

    disposeOwner(owner);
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
