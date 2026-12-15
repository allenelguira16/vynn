import { describe, expect, it, vi } from "vitest";

import {
  addOwnerCleanup,
  allocateOwnerIdentityID,
  captureOwnerIdentityState,
  commitOwnerIdentityState,
  appendOwnerIdentityID,
  createOwner,
  disposeOwner,
  restoreOwnerIdentityState,
  disposeOwners,
  enterOwnerIDTracker,
  getOwner,
  getOwnerChildren,
  getOwnerCleanups,
  getOwnerContextMap,
  getOwnerMounts,
  reserveOwnerIDReservations,
  runWithOwner,
  setOwnerDisposeCallback,
} from "../../src/life-cycle/owner";
import { createComputation } from "../../src/reactivity/graph";
import { $renderEffect } from "../../src/reactivity/effect";
import { $computed } from "../../src/reactivity/computed";
import { $state } from "../../src/reactivity/state";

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
    expect(parent.children).toContain(child);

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

  it("disposes lifecycle children nested beneath a graph computation", () => {
    const root = createOwner(null);
    const computation = runWithOwner(root, () => createComputation(() => {}));
    const cleanup = vi.fn();
    const nested = runWithOwner(computation, () => createOwner());
    nested.cleanups = [cleanup];

    // The root itself has only graph children. A computation can nevertheless
    // own nested lifecycle work that must be traversed during root disposal.
    disposeOwner(root);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(computation.disposed).toBe(true);
    expect(nested.disposed).toBe(true);
    expect(nested.parent).toBeNull();
    expect(root.children).toHaveLength(0);
  });

  it("bulk-disposes synchronous computed siblings and unlinks their shared source", () => {
    const owner = createOwner(null);
    const { source, values } = runWithOwner(owner, () => {
      const source = $state(1);
      const values = Array.from({ length: 3 }, (_, index) =>
        $computed(() => source.value + index),
      );

      return { source, values };
    });

    const previousValues = values.map((value) => value.value);
    const children = owner.children;
    expect(children).toHaveLength(3);

    disposeOwner(owner);

    expect(owner.children).toBe(children);
    expect(children).toHaveLength(0);
    for (const value of values) {
      expect((value as unknown as { disposed?: boolean }).disposed).toBe(true);
    }
    expect(values.map((value) => value.value)).toEqual(previousValues);

    // Disposed computed nodes must no longer be retained as source observers.
    source.value = 2;
    expect(values.map((value) => value.value)).toEqual(previousValues);
  });

  it("preserves nested lifecycle cleanup beneath a computed child", () => {
    const owner = createOwner(null);
    const cleanup = vi.fn();
    let nested!: ReturnType<typeof createOwner>;

    runWithOwner(owner, () => {
      const computed = $computed(() => 1);
      nested = runWithOwner(
        computed as unknown as ReturnType<typeof createOwner>,
        () => createOwner(),
      );
      nested.cleanups = [cleanup];
    });

    disposeOwner(owner);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(nested.disposed).toBe(true);
    expect(nested.parent).toBeNull();
  });

  it("runs disposable cleanup entries in registration order", () => {
    const owner = createOwner(null);
    const calls: string[] = [];
    const disposable = {
      dispose() {
        expect(getOwner()).toBe(owner);
        calls.push("disposable");
      },
    };

    getOwnerCleanups(owner).push(
      () => calls.push("before"),
      disposable,
      () => calls.push("after"),
    );

    disposeOwner(owner);

    expect(calls).toEqual(["before", "disposable", "after"]);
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

  it("lazily creates and reuses owner metadata collections", () => {
    const owner = createOwner(null);

    expect(owner.hasLifecycleWork).toBeUndefined();
    expect(getOwnerChildren(owner)).toBe(owner.children);
    expect(getOwnerCleanups(owner)).toBe(owner.cleanups);
    expect(getOwnerMounts(owner)).toBe(owner.mount);
    expect(getOwnerContextMap(owner)).toBe(owner.context);
    expect(owner.hasLifecycleWork).toBe(true);

    disposeOwner(owner);
  });

  it("keeps identity transaction journals unallocated when a component creates no identities", () => {
    const root = createOwner(null);
    const snapshot = runWithOwner(root, () => captureOwnerIdentityState(root));

    expect(snapshot.changes).toBeUndefined();

    runWithOwner(root, () => commitOwnerIdentityState(snapshot));
    disposeOwner(root);
  });

  it("keeps nested identity transactions isolated when completed frames are reused", () => {
    const root = createOwner(null);
    const tracker = new Map<string, number>();

    runWithOwner(root, () => {
      enterOwnerIDTracker(tracker);
    });

    const outer = runWithOwner(root, () => captureOwnerIdentityState(root));
    const first = runWithOwner(root, () => createOwner());
    const inner = runWithOwner(root, () => captureOwnerIdentityState(root));
    runWithOwner(root, () => createOwner());

    restoreOwnerIdentityState(inner);

    expect(root.nodeCount).toBe(1);
    expect(tracker.get("0")).toBe(1);
    runWithOwner(root, () => commitOwnerIdentityState(outer));

    const next = runWithOwner(root, () => captureOwnerIdentityState(root));
    runWithOwner(root, () => createOwner());
    restoreOwnerIdentityState(next);

    expect(root.nodeCount).toBe(1);
    expect(tracker.get("0")).toBe(1);
    expect(first.id).toBe("0.");

    disposeOwner(root);
  });

  it("lazily journals and restores identity reservations on rollback", () => {
    const root = createOwner(null);
    const tracker = new Map<string, number>();

    runWithOwner(root, () => {
      enterOwnerIDTracker(tracker);
    });

    const snapshot = runWithOwner(root, () => captureOwnerIdentityState(root));
    const child = runWithOwner(root, () => createOwner());

    expect(child.id).toBe("0.");
    expect(snapshot.changes).toBeDefined();
    expect(tracker.get("0")).toBe(1);

    restoreOwnerIdentityState(snapshot);

    expect(root.nodeCount).toBe(0);
    expect(tracker.has("0")).toBe(false);

    disposeOwner(root);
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

  it("ignores owner ID reservations when there is no active owner", () => {
    expect(() => reserveOwnerIDReservations({ "0": 5 })).not.toThrow();
    expect(() => enterOwnerIDTracker(new Map())).not.toThrow();
  });

  it("runs cleanup callbacks and the finalizer in one owner scope", () => {
    const owner = createOwner(null);
    const calls: string[] = [];

    owner.cleanups = [
      () => {
        expect(getOwner()).toBe(owner);
        calls.push("first cleanup");
      },
      () => {
        expect(getOwner()).toBe(owner);
        calls.push("second cleanup");
      },
    ];
    setOwnerDisposeCallback(owner, (disposedOwner) => {
      expect(disposedOwner).toBe(owner);
      expect(getOwner()).toBe(owner);
      calls.push("finalizer");
    });

    disposeOwner(owner);

    expect(calls).toEqual(["first cleanup", "second cleanup", "finalizer"]);
    expect(getOwner()).toBeNull();
  });

  it("marks graph computations that register a lifecycle finalizer", () => {
    const root = createOwner(null);
    const computation = runWithOwner(root, () => createComputation(() => {}));
    const finalize = vi.fn();

    expect(computation.hasLifecycleWork).toBeUndefined();
    setOwnerDisposeCallback(computation, finalize);
    expect(computation.hasLifecycleWork).toBe(true);

    disposeOwner(root);

    expect(finalize).toHaveBeenCalledOnce();
    expect(computation.disposed).toBe(true);
  });

  it("allows internal finalizers to skip the Owner execution context", () => {
    const owner = createOwner(null);
    let activeOwner: unknown = owner;

    setOwnerDisposeCallback(
      owner,
      () => {
        activeOwner = getOwner();
      },
      false,
    );

    disposeOwner(owner);

    expect(activeOwner).toBeNull();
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
    expect(parent.children).toHaveLength(0);
  });

  it("disposes sibling owners in one batch and preserves survivor order", () => {
    const parent = createOwner(null);
    const children = Array.from({ length: 5 }, () =>
      runWithOwner(parent, () => createOwner()),
    );
    const calls: number[] = [];

    children.forEach((child, index) => {
      child.cleanups = [() => calls.push(index)];
    });

    disposeOwners([children[1]!, children[3]!]);

    expect(calls).toEqual([1, 3]);
    expect(parent.children).toEqual([children[0], children[2], children[4]]);
    expect(children[1]!.parent).toBeNull();
    expect(children[3]!.parent).toBeNull();

    disposeOwner(parent);

    expect(calls).toEqual([1, 3, 4, 2, 0]);
    expect(parent.children).toHaveLength(0);
  });

  it("handles parent disposal re-entered from a batched child cleanup", () => {
    const parent = createOwner(null);
    const children = Array.from({ length: 3 }, () =>
      runWithOwner(parent, () => createOwner()),
    );
    const calls: number[] = [];

    children[1]!.cleanups = [() => {
      calls.push(1);
      disposeOwner(parent);
    }];
    children[0]!.cleanups = [() => calls.push(0)];
    children[2]!.cleanups = [() => calls.push(2)];

    disposeOwners([children[1]!, children[2]!]);

    expect(calls).toEqual([1, 2, 0]);
    expect(parent.disposed).toBe(true);
    expect(parent.children).toHaveLength(0);
    expect(children.every((child) => child.disposed)).toBe(true);
  });

  it("continues batch disposal after cleanup errors and compacts siblings", () => {
    const parent = createOwner(null);
    const children = Array.from({ length: 3 }, () =>
      runWithOwner(parent, () => createOwner()),
    );
    const firstError = new Error("first batch cleanup failed");
    const lastError = new Error("last batch cleanup failed");
    const calls: string[] = [];

    children[0]!.cleanups = [() => {
      calls.push("first");
      throw firstError;
    }];
    children[1]!.cleanups = [() => calls.push("middle")];
    children[2]!.cleanups = [() => {
      calls.push("last");
      throw lastError;
    }];

    let thrown: unknown;
    try {
      disposeOwners(children);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([firstError, lastError]);
    expect(calls).toEqual(["first", "middle", "last"]);
    expect(parent.children).toHaveLength(0);
    expect(children.every((child) => child.disposed && child.parent === null)).toBe(true);

    disposeOwner(parent);
  });

  it("runs cleanup callbacks only from the list captured at disposal start", () => {
    const owner = createOwner(null);
    const lateCleanup = vi.fn();

    owner.cleanups = [() => {
      getOwnerCleanups(owner).push(lateCleanup);
    }];

    disposeOwner(owner);

    expect(lateCleanup).not.toHaveBeenCalled();
    expect(owner.cleanups).toEqual([lateCleanup]);

    disposeOwner(owner);
    expect(lateCleanup).not.toHaveBeenCalled();
  });


  it("skips Owner context for explicitly context-free internal cleanups", () => {
    const owner = createOwner(null);
    let activeOwner: ReturnType<typeof getOwner> = owner;
    const calls: string[] = [];

    addOwnerCleanup(owner, () => {
      activeOwner = getOwner();
      calls.push("renderer cleanup");
    }, false);

    disposeOwner(owner);

    expect(calls).toEqual(["renderer cleanup"]);
    expect(activeOwner).toBeNull();
  });

  it("preserves Owner context when a raw cleanup is mixed with context-free cleanups", () => {
    const owner = createOwner(null);
    let contextFreeOwner: ReturnType<typeof getOwner> = null;
    let rawOwner: ReturnType<typeof getOwner> = null;

    addOwnerCleanup(owner, () => {
      contextFreeOwner = getOwner();
    }, false);
    getOwnerCleanups(owner).push(() => {
      rawOwner = getOwner();
    });

    disposeOwner(owner);

    expect(contextFreeOwner).toBe(owner);
    expect(rawOwner).toBe(owner);
  });


  it("bulk-unlinks shared observers owned by removed sibling Owners", () => {
    const parent = createOwner(null);
    const source = $state(0);
    const owners = Array.from({ length: 5 }, () =>
      runWithOwner(parent, () => createOwner()),
    );
    const calls = Array.from({ length: 5 }, () => 0);
    
    owners.forEach((owner, index) => {
      const executionOwner = index === 0
        ? runWithOwner(owner, () => createOwner())
        : owner;
      runWithOwner(executionOwner, () => {
        $renderEffect(() => {
          source.value;
          calls[index]!++;
        });
      });
    });

    expect(calls).toEqual([1, 1, 1, 1, 1]);

    disposeOwners(owners.slice(0, 4));
    expect(parent.children).toEqual([owners[4]]);

    source.value = 1;
    expect(calls).toEqual([1, 1, 1, 1, 2]);

    disposeOwner(parent);
    source.value = 2;
    expect(calls).toEqual([1, 1, 1, 1, 2]);
  });


  it("fast-disposes render computations with two inline dependencies", () => {
    const owner = createOwner(null);
    const first = $state(0);
    const second = $state(0);
    let runs = 0;

    runWithOwner(owner, () => {
      $renderEffect(() => {
        first.value;
        second.value;
        runs++;
      });
    });

    first.value = 1;
    expect(runs).toBe(2);
    second.value = 1;
    expect(runs).toBe(3);

    disposeOwner(owner);
    first.value = 2;
    second.value = 2;

    expect(runs).toBe(3);
  });

});
