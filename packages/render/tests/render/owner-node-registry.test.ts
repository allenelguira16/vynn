// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { createOwner, disposeOwner } from "@vynn/reactivity";
import {
  hasRegisteredOwnerNode,
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  hasRegisteredNodeCleanup,
  disposeNodeOwners,
  registerNodeCleanup,
  registerOwnerNode,
  rootNodes,
  unregisterNodeCleanup,
  unregisterOwnerNode,
} from "@vynn/render";
import { setOwnerFinalizer } from "@vynn/reactivity";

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

  it("preserves an existing Owner finalizer while releasing node associations", () => {
    const owner = createOwner(null, { identity: false });
    const node = document.createElement("div");
    let finalized = false;

    setOwnerFinalizer(owner, () => {
      finalized = true;
    });
    registerOwnerNode(node, owner);

    disposeOwner(owner);

    expect(finalized).toBe(true);
    expect(rootNodes.has(node)).toBe(false);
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

  it("releases directly tracked nodes without allocating an owner reverse entry", () => {
    const owner = createOwner(null, { identity: false });
    const node = document.createElement("div");

    registerOwnerNode(node, owner, false);
    expect(rootNodes.get(node)).toBe(owner);
    expect(hasRegisteredOwnerNode(node)).toBe(true);

    unregisterOwnerNode(node, owner);
    expect(rootNodes.has(node)).toBe(false);
    expect(hasRegisteredOwnerNode(node)).toBe(false);
    disposeOwner(owner);
  });

  it("removes a directly tracked shared-node owner without disturbing the primary owner", () => {
    const primaryOwner = createOwner(null, { identity: false });
    const rowOwner = createOwner(null, { identity: false });
    const node = document.createElement("div");

    registerOwnerNode(node, primaryOwner);
    registerOwnerNode(node, rowOwner, false);

    expect(rootNodes.get(node)).toBe(primaryOwner);
    expect(hasRegisteredOwnerNodeInScope(node, rowOwner)).toBe(true);

    unregisterOwnerNode(node, rowOwner);

    expect(rootNodes.get(node)).toBe(primaryOwner);
    expect(hasRegisteredOwnerNodeInScope(node, rowOwner)).toBe(false);
    expect(hasRegisteredOwnerNodeInScope(node, primaryOwner)).toBe(true);

    disposeOwner(rowOwner);
    disposeOwner(primaryOwner);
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


  it("stores two node cleanups as a compact pair and promotes only for a third", () => {
    const node = document.createElement("div");
    const calls: string[] = [];
    const first = () => {
      calls.push("first");
      unregisterNodeCleanup(node, first);
    };
    const second = () => {
      calls.push("second");
      unregisterNodeCleanup(node, second);
    };
    const third = () => {
      calls.push("third");
      unregisterNodeCleanup(node, third);
    };

    registerNodeCleanup(node, first);
    registerNodeCleanup(node, second);
    registerNodeCleanup(node, second);
    unregisterNodeCleanup(node, first);

    registerNodeCleanup(node, first);
    registerNodeCleanup(node, third);
    unregisterNodeCleanup(node, first);

    expect(hasRegisteredNodeCleanup(node)).toBe(true);
    disposeNodeOwners(node);

    expect(calls).toEqual(["second", "third"]);
    expect(hasRegisteredNodeCleanup(node)).toBe(false);
  });

  it("promotes cleanup pairs to Sets and compacts them after removal", () => {
    const node = document.createElement("div");
    const calls: string[] = [];
    const first = () => {
      calls.push("first");
      unregisterNodeCleanup(node, first);
    };
    const second = () => {
      calls.push("second");
      unregisterNodeCleanup(node, second);
    };
    const third = () => {
      calls.push("third");
      unregisterNodeCleanup(node, third);
    };

    registerNodeCleanup(node, first);
    registerNodeCleanup(node, second);
    registerNodeCleanup(node, third);
    unregisterNodeCleanup(node, first);
    unregisterNodeCleanup(node, second);

    expect(hasRegisteredNodeCleanup(node)).toBe(true);
    disposeNodeOwners(node);

    expect(calls).toEqual(["third"]);
    expect(hasRegisteredNodeCleanup(node)).toBe(false);
  });

  it("disposes directly registered text-node owners and cleanups", () => {
    const owner = createOwner(null, { identity: false });
    const text = document.createTextNode("managed text");
    let cleanupCount = 0;
    let cleanup!: () => void;

    cleanup = () => {
      cleanupCount++;
      unregisterNodeCleanup(text, cleanup);
    };

    registerOwnerNode(text, owner);
    registerNodeCleanup(text, cleanup);

    disposeNodeOwners(text);

    expect(owner.disposed).toBe(true);
    expect(cleanupCount).toBe(1);
    expect(hasRegisteredOwnerNode(text)).toBe(false);
    expect(hasRegisteredNodeCleanup(text)).toBe(false);
  });

  it("collects nested Owners and slot cleanups throughout a subtree", () => {
    const owner = createOwner(null, { identity: false });
    const root = document.createElement("div");
    const child = document.createElement("span");
    const text = document.createTextNode("nested managed text");
    let cleanupCount = 0;
    let cleanup!: () => void;

    cleanup = () => {
      cleanupCount++;
      unregisterNodeCleanup(child, cleanup);
    };

    root.append(child);
    child.append(text);
    registerOwnerNode(text, owner);
    registerNodeCleanup(child, cleanup);

    disposeNodeOwners(root);

    expect(owner.disposed).toBe(true);
    expect(cleanupCount).toBe(1);
    expect(hasRegisteredOwnerNode(text)).toBe(false);
    expect(hasRegisteredNodeCleanup(child)).toBe(false);
  });

  it("disposes lifecycle computations registered directly as node cleanups", () => {
    const owner = createOwner(null, { identity: false });
    const node = document.createElement("div");
    const calls: string[] = [];

    setOwnerFinalizer(owner, () => {
      calls.push("owner");
    });
    registerOwnerNode(node, owner);

    const cleanup = {
      dispose() {
        calls.push("cleanup");
        unregisterNodeCleanup(node, cleanup);
      },
    };

    registerNodeCleanup(node, cleanup);
    expect(hasRegisteredNodeCleanup(node)).toBe(true);

    disposeNodeOwners(node);

    expect(calls).toEqual(["cleanup", "owner"]);
    expect(owner.disposed).toBe(true);
    expect(hasRegisteredNodeCleanup(node)).toBe(false);
  });

  it("ignores unregistered leaf nodes without changing the DOM", () => {
    const text = document.createTextNode("plain text");

    expect(() => disposeNodeOwners(text)).not.toThrow();
    expect(text.textContent).toBe("plain text");
  });
});
