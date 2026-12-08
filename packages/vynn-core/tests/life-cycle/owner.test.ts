import { describe, expect, it, vi } from "vitest";

import { getOwnerContext, setOwnerContext } from "../../src/context/owner-context";

import {
  allocateOwnerIdentityID,
  appendOwnerIdentityID,
  addOwnerCleanup,
  addOwnerCleanupHandle,
  createOwner,
  disposeOwner,
  enterOwnerIDTracker,
  getOwner,
  removeOwnerCleanup,
  getOwnerMounts,
  reserveOwnerIDReservations,
  runWithOwner,
  setOwnerDisposeCallback,
  attachOwnerToNode,
} from "../../src/life-cycle/owner";

describe("life-cycle/owner.ts", () => {
  it("creates a root owner", () => {
    const owner = createOwner(null);

    expect(owner.parent).toBeNull();
    expect(owner.id).toBe("0");

    disposeOwner(owner);
  });

  it("restores the previous owner after execution", () => {
    const owner = createOwner(null);

    expect(getOwner()).toBeNull();

    runWithOwner(owner, () => {
      expect(getOwner()).toBe(owner);
    });

    expect(getOwner()).toBeNull();

    disposeOwner(owner);
  });

  it("attaches child owners to their parent", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());

    expect(child.parent).toBe(parent);
    expect(parent.firstChild).toBe(child);

    disposeOwner(parent);
  });

  it("unlinks an individually disposed child without disturbing its siblings", () => {
    const parent = createOwner(null);
    const oldest = createOwner(parent);
    const middle = createOwner(parent);
    const newest = createOwner(parent);

    expect(parent.firstChild).toBe(newest);
    expect(newest.nextSibling).toBe(middle);
    expect(middle.previousSibling).toBe(newest);

    disposeOwner(middle);

    expect(parent.firstChild).toBe(newest);
    expect(newest.nextSibling).toBe(oldest);
    expect(oldest.previousSibling).toBe(newest);

    disposeOwner(parent);
    expect(parent.firstChild).toBeNull();
  });

  it("keeps sibling traversal intact when a cleanup disposes a pending sibling", () => {
    const parent = createOwner(null);
    const oldest = createOwner(parent);
    const middle = createOwner(parent);
    const newest = createOwner(parent);
    const calls: string[] = [];

    addOwnerCleanup(newest, () => {
      calls.push("newest");
      disposeOwner(middle);
    });
    addOwnerCleanup(middle, () => calls.push("middle"));
    addOwnerCleanup(oldest, () => calls.push("oldest"));

    disposeOwner(parent);

    expect(calls).toEqual(["newest", "middle", "oldest"]);
    expect(parent.firstChild).toBeNull();
    expect(oldest.disposed).toBe(true);
    expect(middle.disposed).toBe(true);
    expect(newest.disposed).toBe(true);
  });

  it("preserves the detached sibling chain when a cleanup disposes a non-adjacent sibling", () => {
    const parent = createOwner(null);
    const oldest = createOwner(parent);
    const middle = createOwner(parent);
    const newest = createOwner(parent);
    const calls: string[] = [];

    addOwnerCleanup(newest, () => {
      calls.push("newest");
      disposeOwner(oldest);
    });
    addOwnerCleanup(middle, () => calls.push("middle"));
    addOwnerCleanup(oldest, () => calls.push("oldest"));

    disposeOwner(parent);

    expect(calls).toEqual(["newest", "oldest", "middle"]);
    expect(parent.firstChild).toBeNull();
    expect(oldest.disposed).toBe(true);
    expect(middle.disposed).toBe(true);
    expect(newest.disposed).toBe(true);
    expect(oldest.nextSibling).toBeNull();
    expect(middle.nextSibling).toBeNull();
    expect(newest.nextSibling).toBeNull();
  });

  it("disposes children created during descendant cleanups", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const calls: string[] = [];
    let lateChild!: ReturnType<typeof createOwner>;

    addOwnerCleanup(child, () => {
      lateChild = runWithOwner(parent, () => createOwner());
      addOwnerCleanup(lateChild, () => calls.push("late child"));
    });
    addOwnerCleanup(child, () => calls.push("child"));

    addOwnerCleanup(parent, () => calls.push("parent"));

    disposeOwner(parent);

    expect(calls).toEqual(["child", "late child", "parent"]);
    expect(child.disposed).toBe(true);
    expect(lateChild.disposed).toBe(true);
    expect(parent.firstChild).toBeNull();
    expect(lateChild.parent).toBeNull();
    expect(lateChild.nextSibling).toBeNull();
  });

  it("keeps inherited owner context available while child cleanups run", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const key = Symbol("owner-context");
    let value: string | undefined;

    runWithOwner(parent, () => setOwnerContext(key, "parent value"));
    addOwnerCleanup(child, () => {
      value = runWithOwner(child, () => getOwnerContext<string>(key));
    });

    disposeOwner(parent);

    expect(value).toBe("parent value");
    expect(child.parent).toBeNull();
    expect(child.context).toBeUndefined();
    expect(parent.context).toBeUndefined();
  });

  it("keeps ordinary child Owners before computations in one sibling chain", () => {
    const parent = createOwner(null);
    const calls: string[] = [];

    const firstComputation = attachOwnerToNode(
      { dispose: () => calls.push("computation 1") },
      parent,
      () => calls.push("computation finalizer 1"),
    );
    const firstChild = createOwner(parent);
    addOwnerCleanup(firstChild, () => calls.push("child 1"));

    const secondComputation = attachOwnerToNode(
      { dispose: () => calls.push("computation 2") },
      parent,
      () => calls.push("computation finalizer 2"),
    );
    const secondChild = createOwner(parent);
    addOwnerCleanup(secondChild, () => calls.push("child 2"));

    expect(parent.firstChild).toBe(secondChild);
    expect(parent.lastChild).toBe(secondComputation);
    expect(secondChild.nextSibling).toBe(firstChild);
    expect(firstChild.nextSibling).toBe(firstComputation);
    expect(firstComputation.nextSibling).toBe(secondComputation);

    disposeOwner(parent);

    expect(calls).toEqual([
      "child 2",
      "child 1",
      "computation finalizer 1",
      "computation 1",
      "computation finalizer 2",
      "computation 2",
    ]);
    expect(parent.firstChild).toBeNull();
    expect(parent.lastChild).toBeNull();
    expect(firstChild.parent).toBeNull();
    expect(firstComputation.parent).toBeNull();
    expect(secondComputation.parent).toBeNull();
  });

  it("unlinks individually disposed computations from the shared sibling chain", () => {
    const parent = createOwner(null);
    const firstComputation = attachOwnerToNode({ dispose: () => {} }, parent);
    const child = createOwner(parent);
    const lastComputation = attachOwnerToNode({ dispose: () => {} }, parent);

    firstComputation.dispose();

    expect(parent.firstChild).toBe(child);
    expect(child.nextSibling).toBe(lastComputation);
    expect(lastComputation.previousSibling).toBe(child);

    lastComputation.dispose();

    expect(parent.firstChild).toBe(child);
    expect(parent.lastChild).toBe(child);
    expect(child.previousSibling).toBeNull();
    expect(child.nextSibling).toBeNull();

    disposeOwner(parent);
  });

  it("disposes children before parent cleanups", () => {
    const owner = createOwner(null);
    const child = runWithOwner(owner, () => createOwner());
    const calls: string[] = [];

    child.cleanups = [() => calls.push("child")];
    owner.cleanups = [() => calls.push("parent")];

    disposeOwner(owner);

    expect(calls).toEqual(["child", "parent"]);
    expect(owner.disposed).toBe(true);
    expect(child.disposed).toBe(true);
  });

  it("runs cleanup callbacks only once", () => {
    const owner = createOwner(null);
    const cleanup = vi.fn();

    owner.cleanups = [cleanup];

    disposeOwner(owner);
    disposeOwner(owner);

    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("restores the owner when the callback throws", () => {
    const owner = createOwner(null);

    expect(() =>
      runWithOwner(owner, () => {
        throw new Error("test error");
      }),
    ).toThrow("test error");

    expect(getOwner()).toBeNull();

    disposeOwner(owner);
  });

  it("lazily allocates context and observes ancestor writes made after child creation", () => {
    const owner = createOwner(null);
    const child = createOwner(owner);
    const key = Symbol("late-owner-context");

    expect(owner.context).toBeUndefined();
    expect(child.context).toBeUndefined();

    runWithOwner(owner, () => setOwnerContext(key, "late ancestor value"));
    expect(runWithOwner(child, () => getOwnerContext<string>(key))).toBe("late ancestor value");

    runWithOwner(child, () => setOwnerContext(key, "child value"));
    expect(Object.prototype.hasOwnProperty.call(child.context, key)).toBe(true);
    expect(runWithOwner(child, () => getOwnerContext<string>(key))).toBe("child value");
    expect(runWithOwner(owner, () => getOwnerContext<string>(key))).toBe("late ancestor value");

    disposeOwner(owner);
    expect(owner.context).toBeUndefined();
    expect(child.context).toBeUndefined();
  });

  it("does not add hydration metadata fields to transparent computation Owners", () => {
    const node = attachOwnerToNode({ dispose: () => {} }, null);

    expect(Object.hasOwn(node, "id")).toBe(false);
    expect(Object.hasOwn(node, "nodeCount")).toBe(false);
    expect(Object.hasOwn(node, "identityReservations")).toBe(false);
    expect(Object.hasOwn(node, "identityTrackerOwner")).toBe(false);
    expect(Object.hasOwn(node, "identityTrackers")).toBe(false);
    expect(node.identityOwner).toBeNull();

    node.dispose();
  });

  it("does not attach new child Owners after disposal has completed", () => {
    const owner = createOwner(null);

    disposeOwner(owner);

    expect(() => createOwner(owner)).toThrow(
      "Cannot create an owner under an already disposed owner.",
    );
    expect(owner.firstChild).toBeNull();
    expect(owner.lastChild).toBeNull();
  });

  it("does not retain cleanup registrations made after owner disposal", () => {
    const owner = createOwner(null);
    const cleanup = vi.fn();

    disposeOwner(owner);

    addOwnerCleanup(owner, cleanup);
    const handle = addOwnerCleanupHandle(owner, cleanup);

    expect(owner.cleanups).toBeUndefined();
    expect(handle.owner).toBeNull();
    expect(handle.cleanup).toBeUndefined();
    expect(handle.active).toBe(false);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("releases mount callbacks when owner is disposed", () => {
    const owner = createOwner(null);
    const mount = vi.fn();

    getOwnerMounts(owner).push(mount);
    expect(owner.mount).toContain(mount);

    disposeOwner(owner);

    expect(owner.mount).toBeUndefined();
    expect(getOwnerMounts(owner)).toEqual([]);
    expect(owner.mount).toBeUndefined();
  });

  it("keeps cleanup storage compact and supports removable handles", () => {
    const owner = createOwner(null);
    const first = vi.fn();
    const second = vi.fn();

    expect(owner.firstChild).toBeNull();
    expect(owner.cleanups).toBeUndefined();
    expect(getOwnerMounts(owner)).toBe(owner.mount);

    addOwnerCleanup(owner, first);
    expect(owner.cleanups).toBe(first);

    const secondHandle = addOwnerCleanupHandle(owner, second);
    expect(Array.isArray(owner.cleanups)).toBe(true);

    removeOwnerCleanup(owner, secondHandle);
    expect(owner.cleanups).toBe(first);
    expect(secondHandle.cleanup).toBeUndefined();

    disposeOwner(owner);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });

  it("removes only the selected cleanup handle and preserves FIFO order", () => {
    const owner = createOwner(null);
    const calls: string[] = [];
    const first = addOwnerCleanupHandle(owner, () => calls.push("first"));
    const removed = addOwnerCleanupHandle(owner, () => calls.push("removed"));
    const last = addOwnerCleanupHandle(owner, () => calls.push("last"));

    removeOwnerCleanup(owner, removed);
    removeOwnerCleanup(owner, removed);

    disposeOwner(owner);

    expect(calls).toEqual(["first", "last"]);
    expect(first.active).toBe(false);
    expect(last.active).toBe(false);
    expect(removed.active).toBe(false);
  });

  it("does not cancel captured callbacks when a cleanup removes a pending handle", () => {
    const owner = createOwner(null);
    const pendingCleanup = vi.fn();
    let pendingHandle!: ReturnType<typeof addOwnerCleanupHandle>;

    addOwnerCleanup(owner, () => {
      removeOwnerCleanup(owner, pendingHandle);
    });
    pendingHandle = addOwnerCleanupHandle(owner, pendingCleanup);

    disposeOwner(owner);

    expect(pendingCleanup).toHaveBeenCalledOnce();
  });

  it("compacts removable cleanup tombstones on later registration", () => {
    const owner = createOwner(null);
    const calls: number[] = [];
    const handles = Array.from({ length: 18 }, (_, index) =>
      addOwnerCleanupHandle(owner, () => calls.push(index)),
    );

    for (const handle of handles.slice(0, 9)) {
      removeOwnerCleanup(owner, handle);
    }

    expect(Array.isArray(owner.cleanups)).toBe(true);
    expect(owner.cleanups).toHaveLength(18);

    addOwnerCleanup(owner, () => calls.push(18));

    expect(Array.isArray(owner.cleanups)).toBe(true);
    expect(owner.cleanups).toHaveLength(10);

    disposeOwner(owner);

    expect(calls).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it("does not remove a cleanup handle from a different owner", () => {
    const owner = createOwner(null);
    const otherOwner = createOwner(null);
    const cleanup = vi.fn();
    const handle = addOwnerCleanupHandle(owner, cleanup);

    removeOwnerCleanup(otherOwner, handle);

    disposeOwner(owner);
    disposeOwner(otherOwner);

    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("supports transparent owners without consuming an identity slot", () => {
    const root = createOwner(null);
    let transparent!: ReturnType<typeof createOwner>;
    let child!: ReturnType<typeof createOwner>;

    runWithOwner(root, () => {
      transparent = createOwner(root, { identity: false });
      child = createOwner(transparent);
    });

    expect(transparent.id).toBeUndefined();
    expect(transparent.identityOwner).toBe(root);
    expect(Object.hasOwn(transparent, "id")).toBe(false);
    expect(Object.hasOwn(transparent, "nodeCount")).toBe(false);
    expect(Object.hasOwn(transparent, "identityReservations")).toBe(false);
    expect(child.id).toBe("0.");
    expect(root.nodeCount).toBe(1);

    disposeOwner(root);
  });

  it("encodes nonzero identity indexes and compresses consecutive zero indexes", () => {
    expect(appendOwnerIdentityID("0", 0)).toBe("0.");
    expect(appendOwnerIdentityID("0", 1)).toBe("01");
    expect(appendOwnerIdentityID("0", 35)).toBe("0z");
    expect(appendOwnerIdentityID("0", 36)).toBe("0A10");
    expect(appendOwnerIdentityID("0..", 0)).toBe("0~3");
    expect(appendOwnerIdentityID("0~3", 0)).toBe("0~4");
    expect(appendOwnerIdentityID("0~A10", 0)).toBe("0~A11");
    expect(appendOwnerIdentityID("0~@", 0)).toBe("0~@.");
  });

  it("allocates resource IDs alongside child owner identities", () => {
    expect(allocateOwnerIdentityID()).toBeUndefined();

    const root = createOwner(null);
    const resourceID = runWithOwner(root, () => allocateOwnerIdentityID());
    const child = runWithOwner(root, () => createOwner());

    expect(resourceID).toBe("0.");
    expect(child.id).toBe("01");

    disposeOwner(root);
  });

  it("records identity reservations through transparent owner scopes", () => {
    const root = createOwner(null);
    const tracker = new Map<string, number>();

    runWithOwner(root, () => {
      enterOwnerIDTracker(tracker);
      const transparent = createOwner(root, { identity: false });

      runWithOwner(transparent, () => {
        expect(allocateOwnerIdentityID()).toBe("0.");
      });
    });

    expect(tracker.get("0")).toBe(1);

    runWithOwner(root, () => {
      reserveOwnerIDReservations({
        "0": 4,
        invalid: -1,
        unsafe: Number.MAX_SAFE_INTEGER + 1,
      });
    });

    expect(root.nodeCount).toBe(4);
    const next = runWithOwner(root, () => createOwner());
    expect(next.id).toBe("04");

    disposeOwner(root);
  });

  it("shares identity reservations with owners created below transparent scopes", () => {
    const root = createOwner(null);
    const transparent = createOwner(root, { identity: false });

    runWithOwner(transparent, () => {
      reserveOwnerIDReservations({ "0.": 4 });
    });

    const child = createOwner(transparent);
    const grandchild = createOwner(child);

    expect(child.id).toBe("0.");
    expect(child.nodeCount).toBe(5);
    expect(grandchild.id).toBe("0.4");

    disposeOwner(root);
  });

  it("updates tracker caches for existing descendants without crossing nested scopes", () => {
    const root = createOwner(null);
    const nestedScope = createOwner(root, { identity: false });
    const nestedDescendant = createOwner(nestedScope);
    const sibling = createOwner(root);
    const outerTracker = new Map<string, number>();
    const nestedTracker = new Map<string, number>();

    // Register both trackers after their descendant Owners already exist.
    runWithOwner(root, () => enterOwnerIDTracker(outerTracker));
    runWithOwner(nestedScope, () => enterOwnerIDTracker(nestedTracker));

    runWithOwner(nestedDescendant, () => allocateOwnerIdentityID());
    runWithOwner(sibling, () => allocateOwnerIdentityID());

    expect(outerTracker.get(nestedDescendant.id!)).toBe(1);
    expect(nestedTracker.get(nestedDescendant.id!)).toBe(1);
    expect(outerTracker.get(sibling.id!)).toBe(1);
    expect(nestedTracker.has(sibling.id!)).toBe(false);

    disposeOwner(root);
  });

  it("releases an identity owner's reservation entry when the owner is disposed", () => {
    const root = createOwner(null);
    const child = createOwner(root);

    createOwner(child);

    expect(root.identityReservations?.has(child.id!)).toBe(true);

    disposeOwner(child);

    expect(root.identityReservations?.has(child.id!)).toBe(false);

    disposeOwner(root);
  });

  it("releases inherited identity registry and tracker references on disposal", () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const tracker = new Map<string, number>();

    runWithOwner(root, () => enterOwnerIDTracker(tracker));

    expect(root.identityReservations).toBeInstanceOf(Map);
    expect(child.identityReservations).toBeUndefined();
    expect(child.identityTrackerOwner).toBe(root);

    disposeOwner(root);

    expect(root.identityReservations).toBeUndefined();
    expect(root.identityTrackers).toBeUndefined();
    expect(root.identityTrackerOwner).toBeUndefined();
    expect(child.identityReservations).toBeUndefined();
    expect(child.identityTrackerOwner).toBeUndefined();
  });

  it("ignores owner ID reservations when there is no active owner", () => {
    expect(() => reserveOwnerIDReservations({ "0": 5 })).not.toThrow();
    expect(() => enterOwnerIDTracker(new Map())).not.toThrow();
  });

  it("runs the owner finalizer only once", () => {
    const owner = createOwner(null);
    const finalize = vi.fn();

    setOwnerDisposeCallback(owner, finalize);

    disposeOwner(owner);
    disposeOwner(owner);

    expect(finalize).toHaveBeenCalledOnce();
  });

  it("continues through failing cleanups and reports every failure", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const first = new Error("first cleanup failed");
    const second = new Error("second cleanup failed");
    const calls: string[] = [];

    child.cleanups = [() => {
      calls.push("child");
      throw first;
    }];
    parent.cleanups = [
      () => {
        calls.push("parent first");
        throw second;
      },
      () => calls.push("parent last"),
    ];

    let thrown: unknown;
    try {
      disposeOwner(parent);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([first, second]);
    expect(calls).toEqual(["child", "parent first", "parent last"]);
    expect(parent.disposed).toBe(true);
    expect(child.disposed).toBe(true);
    expect(parent.firstChild).toBeNull();
  });

  it("runs cleanup callbacks only from the list captured at disposal start", () => {
    const owner = createOwner(null);
    const lateCleanup = vi.fn();

    owner.cleanups = [() => {
      addOwnerCleanup(owner, lateCleanup);
    }];

    disposeOwner(owner);

    expect(lateCleanup).not.toHaveBeenCalled();
    expect(owner.cleanups).toBeUndefined();

    disposeOwner(owner);
    expect(lateCleanup).not.toHaveBeenCalled();
  });

});
