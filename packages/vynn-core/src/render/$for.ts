import type { JSX } from "../types/jsx";


import {
  createOwner,
  disposeOwner,
  disposeOwners,
  getOwner,
  runWithOwner,
  setOwnerDisposeCallback,
  type Owner,
} from "../life-cycle/owner";
import { $computed } from "../reactivity/computed";
import { untrack } from "../reactivity/effect";
import { createStateValue, type State } from "../reactivity/state";
import { hasRegisteredOwnerNode, registerOwnerNode } from "./$cmpnt.util";
import { $nodes } from "./$nodes";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";

const FOR_IDENTITY = Symbol("vynn.for.identity");
const FOR_ITEM_STATE = Symbol("vynn.for.item-state");
const FOR_INDEX_STATE = Symbol("vynn.for.index-state");

type ForRow<T> = Owner & {
  [FOR_IDENTITY]?: unknown;
  [FOR_ITEM_STATE]?: State<T>;
  [FOR_INDEX_STATE]?: State<number>;
};

type ForBucket = {
  entries: number[];
  nextIndex: number;
};

type ForIdentityEntry = number | ForBucket;

function registerRenderedNodes(value: JSX.Element, owner: Owner): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      registerRenderedNodes(child as JSX.Element, owner);
    }
    return;
  }

  if (value && typeof value === "object" && "nodeType" in value) {
    if (!hasRegisteredOwnerNode(value as Node)) registerOwnerNode(value as Node, owner);
  }
}

function releaseForRow(owner: Owner): void {
  const entry = owner as ForRow<unknown>;
  delete entry[FOR_IDENTITY];
  delete entry[FOR_ITEM_STATE];
  delete entry[FOR_INDEX_STATE];
}

// Map uses SameValueZero, while the existing identity behavior uses Object.is.
// Keep -0 and +0 distinct without penalizing the common object/string/number path.
const negativeZeroIdentity = Symbol("vynn.negative-zero");

function normalizeIdentity(identity: unknown): unknown {
  return typeof identity === "number" && Object.is(identity, -0)
    ? negativeZeroIdentity
    : identity;
}

export function $for<T>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey: undefined,
  warnMissingKey: true,
): JSX.Element;

export function $for<T>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: State<T>, index: State<number>) => JSX.Element,
  getKey: (item: T, index: number) => K,
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each:
    | ((item: T, index: State<number>) => JSX.Element)
    | ((item: State<T>, index: State<number>) => JSX.Element),
  getKey: ((item: T, index: number) => K) | undefined,
  warnMissingKey: true,
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each:
    | ((item: T, index: State<number>) => JSX.Element)
    | ((item: State<T>, index: State<number>) => JSX.Element),
  getKey: ((item: T, index: number) => K) | undefined,
  warnMissingKey: boolean,
  stableRow?: boolean,
  trackIndex?: boolean,
): JSX.Element;

export function $for<T>(
  items: () => T[],
  each:
    | ((item: T, index: State<number>) => JSX.Element)
    | ((item: State<T>, index: State<number>) => JSX.Element),
  getKey?: (item: T, index: number) => unknown,
  warnMissingKey = false,
  stableRow = false,
  trackIndex = true,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const keyed = getKey !== undefined;
  let parentOwner = getOwner();
  let warnedAboutMissingKey = false;

  const warnAboutMissingKey = (length: number): void => {
    if (!warnMissingKey || keyed || warnedAboutMissingKey || length === 0 || !import.meta.env.DEV) {
      return;
    }

    warnedAboutMissingKey = true;
    console.warn(
      "[vynn] Each child in a list should have a unique `key` prop. " +
        "Add `key` to the root JSX element returned by `.map()` to preserve row identity " +
        "when items are reordered or replaced.",
    );
  };

  const invokeEach = each as (
    item: T | State<T>,
    index: State<number>,
  ) => JSX.Element;
  const renderEach = (item: T | State<T>, index?: State<number>): JSX.Element =>
    withDOMNamespace(namespace, () => invokeEach(item, index as State<number>));

  const createRowNode = (
    item: T | State<T>,
    index: State<number> | undefined,
    owner: Owner,
  ): JSX.Element =>
    $nodes(() => {
      // Keep each row associated with its matched item, not its current array
      // position. Reordering then moves the existing row without invoking its
      // component callback again or recreating component-local state.
      //
      // Keyed callbacks receive a reactive item cell. Replacing an object with
      // another object having the same key updates this cell while preserving
      // the matched row scope and local state.
      return renderEach(item, index);
    }, undefined, owner);

  const createRow = (
    item: T,
    identity: unknown,
    index: number,
    outputNodes: JSX.Element[],
  ): ForRow<T> => {
    // A row is a lifecycle boundary. Its renderer effects, nested components,
    // and user-created effects must not outlive the entry when it is removed.
    // Transparent owners do not consume an additional hydration identity slot.
    //
    // Keep row state on the Owner and the rendered node in the list's existing
    // output array. This avoids both a separate ForRow object and a duplicate
    // per-row node reference.
    const owner = createOwner(parentOwner, { identity: false });
    const entry = owner as ForRow<T>;
    setOwnerDisposeCallback(owner, releaseForRow);

    try {
      return runWithOwner(owner, () => {
        const indexState = trackIndex ? createStateValue(index) : undefined;
        const itemState = keyed ? createStateValue(item) : undefined;
        const renderedItem = itemState ?? item;

        entry[FOR_IDENTITY] = identity;
        entry[FOR_ITEM_STATE] = itemState;
        entry[FOR_INDEX_STATE] = indexState;
        const rendered = stableRow
          ? renderEach(renderedItem, indexState)
          : createRowNode(renderedItem, indexState, owner);

        if (stableRow) {
          registerRenderedNodes(rendered, owner);
        }

        outputNodes.push(rendered);

        return entry;
      });
    } catch (cause) {
      try {
        disposeOwner(owner);
      } catch (cleanupCause) {
        throw new AggregateError(
          [cause, cleanupCause],
          "[Vynn] A list entry failed to render and its cleanup also failed.",
        );
      }
      throw cause;
    }
  };

  if (import.meta.env.SSR) {
    return $nodes(() => {
      const values = items();
      warnAboutMissingKey(values.length);

      return values.map((item, i) => {
        // List indexes are synchronous cells, not async resources. Avoid
        // allocating resource slots/controllers for every rendered item.
        const indexState = trackIndex ? createStateValue(i) : undefined;
        return keyed
          ? renderEach(createStateValue(item), indexState)
          : renderEach(item, indexState);
      });
    });
  }

  const listOwner = createOwner(parentOwner, { identity: false });
  parentOwner = listOwner;

  let result: JSX.Element[] = [];
  // These arrays stay aligned: row Owners retain lifecycle/key state, while
  // the output array retains their DOM/JSX nodes without duplicating references.
  let oldEntries: ForRow<T>[] = [];
  let initialized = false;

  const getListValue = () => {
    const newItems = items();
    warnAboutMissingKey(newItems.length);

    // Subscribe to the array structure and slots so in-place store
    // reconciliation can invalidate the list when items are inserted/removed.
    const newItemsLength = newItems.length;
    for (let i = 0; i < newItemsLength; i++) {
      void newItems[i];
    }

    // Evaluate selectors while tracking. A reactive key change must trigger a
    // new reconciliation pass. The actual diff remains untracked.
    const newIdentities = keyed
      ? newItems.map((item, index) => getKey!(item, index))
      : newItems;

    if (keyed && import.meta.env.DEV) {
      const seen = new Set<unknown>();

      for (const identity of newIdentities) {
        const normalized = normalizeIdentity(identity);
        if (seen.has(normalized)) {
          console.warn(
            "[vynn] Duplicate key detected in a $for list. Keys should be unique among sibling rows.",
          );
        } else {
          seen.add(normalized);
        }
      }
    }

    untrack(() => {
      /*
       * First render.
       */
      if (!initialized) {
        const entries: ForRow<T>[] = [];
        const nodes: JSX.Element[] = [];

        try {
          for (let index = 0; index < newItems.length; index++) {
            entries.push(createRow(newItems[index], newIdentities[index], index, nodes));
          }
        } catch (cause) {
          const cleanupErrors: unknown[] = [];
          for (let index = entries.length - 1; index >= 0; index--) {
            const entry = entries[index]!;
            try {
              disposeOwner(entry);
            } catch (cleanupCause) {
              cleanupErrors.push(cleanupCause);
            }
          }

          if (cleanupErrors.length > 0) {
            throw new AggregateError(
              [cause, ...cleanupErrors],
              "[Vynn] A list failed to render and cleanup of earlier entries also failed.",
            );
          }
          throw cause;
        }

        oldEntries = entries;
        result = nodes;
        initialized = true;

        return;
      }

      /*
       * Index old entries by identity. Buckets preserve deterministic FIFO
       * matching for duplicate values while ensuring an entry is reused once.
       */
      // The common case is one row per key. Store its old index directly and
      // allocate a bucket only when duplicate identities actually occur.
      const oldByIdentity = new Map<unknown, ForIdentityEntry>();

      for (let index = 0; index < oldEntries.length; index++) {
        const entry = oldEntries[index]!;
        const identity = normalizeIdentity(entry[FOR_IDENTITY]);
        const previous = oldByIdentity.get(identity);

        if (previous === undefined) {
          oldByIdentity.set(identity, index);
        } else if (typeof previous === "number") {
          oldByIdentity.set(identity, {
            entries: [previous, index],
            nextIndex: 0,
          });
        } else {
          previous.entries.push(index);
        }
      }

      const newEntries: ForRow<T>[] = [];
      const createdEntries: ForRow<T>[] = [];
      const nodes: JSX.Element[] = [];

      try {
        for (let i = 0; i < newItems.length; i++) {
          const newItem = newItems[i];
          const identity = newIdentities[i];
          const normalizedIdentity = normalizeIdentity(identity);
          const bucket = oldByIdentity.get(normalizedIdentity);
          let oldIndex: number | undefined;

          if (typeof bucket === "number") {
            oldIndex = bucket;
            oldByIdentity.delete(normalizedIdentity);
          } else if (bucket && bucket.nextIndex < bucket.entries.length) {
            oldIndex = bucket.entries[bucket.nextIndex++];
            if (bucket.nextIndex === bucket.entries.length) {
              oldByIdentity.delete(normalizedIdentity);
            }
          }
          if (oldIndex !== undefined) {
            const entry = oldEntries[oldIndex]!;

            // Preserve the existing DOM and reactive subtree.
            entry[FOR_IDENTITY] = identity;

            // Keyed rows read the current item through this stable reactive cell.
            if (entry[FOR_ITEM_STATE]) {
              entry[FOR_ITEM_STATE].value = newItem;
            }

            if (entry[FOR_INDEX_STATE]) entry[FOR_INDEX_STATE].value = i;
            newEntries.push(entry);
            nodes.push(result[oldIndex]!);
          } else {
            const created = createRow(newItem, identity, i, nodes);
            createdEntries.push(created);
            newEntries.push(created);
          }
        }
      } catch (cause) {
        const cleanupErrors: unknown[] = [];
        for (let index = createdEntries.length - 1; index >= 0; index--) {
          const entry = createdEntries[index]!;
          try {
            disposeOwner(entry);
          } catch (cleanupCause) {
            cleanupErrors.push(cleanupCause);
          }
        }

        if (cleanupErrors.length > 0) {
          throw new AggregateError(
            [cause, ...cleanupErrors],
            "[Vynn] A list update failed and cleanup of newly created entries also failed.",
          );
        }
        throw cause;
      }

      // Entries not consumed from the identity buckets no longer belong to
      // the rendered list. Dispose their complete reactive subtree now rather
      // than leaving its effects attached to the parent render scope.
      const removedEntries: ForRow<T>[] = [];
      for (const entry of oldByIdentity.values()) {
        if (typeof entry === "number") {
          removedEntries.push(oldEntries[entry]!);
          continue;
        }

        for (let index = entry.nextIndex; index < entry.entries.length; index++) {
          removedEntries.push(oldEntries[entry.entries[index]!]!);
        }
      }

      oldEntries = newEntries;
      result = nodes;

      disposeOwners(
        removedEntries,
        "[Vynn] Multiple removed list entry cleanups failed.",
      );
    });

    return result;
  };

  const value = runWithOwner(listOwner, () => $computed(getListValue));

  return $nodes(() => value.value, undefined, listOwner);
}

export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== typeof b) {
    return false;
  }

  if (a === null || b === null) {
    return false;
  }

  if (typeof a !== "object") {
    return false;
  }

  if (typeof b !== "object") {
    return false;
  }

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }

  if (a instanceof RegExp && b instanceof RegExp) {
    return a.source === b.source && a.flags === b.flags;
  }

  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) {
      return false;
    }

    for (const [keyA, valueA] of a) {
      let found = false;

      for (const [keyB, valueB] of b) {
        if (isEqual(keyA, keyB) && isEqual(valueA, valueB)) {
          found = true;
          break;
        }
      }

      if (!found) {
        return false;
      }
    }

    return true;
  }

  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) {
      return false;
    }

    for (const valueA of a) {
      let found = false;

      for (const valueB of b) {
        if (isEqual(valueA, valueB)) {
          found = true;
          break;
        }
      }

      if (!found) {
        return false;
      }
    }

    return true;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      return false;
    }

    if (a.length !== b.length) {
      return false;
    }

    for (let i = 0; i < a.length; i++) {
      if (!isEqual(a[i], b[i])) {
        return false;
      }
    }

    return true;
  }

  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);

  if (keysA.length !== keysB.length) {
    return false;
  }

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) {
      return false;
    }

    if (
      !isEqual((a as Record<PropertyKey, unknown>)[key], (b as Record<PropertyKey, unknown>)[key])
    ) {
      return false;
    }
  }

  return true;
}
