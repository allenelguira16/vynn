import type { JSX } from "../types/jsx";

import {
  createOwner,
  disposeOwner,
  disposeOwners,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  setOwnerDisposeCallback,
  type Owner,
} from "@vynn/reactivity";
import { $computed } from "@vynn/reactivity";
import { $renderEffectInternal } from "@vynn/reactivity";
import { notify, track, type Source } from "@vynn/reactivity";
import { untrack } from "@vynn/reactivity";
import { createStateValue, type State } from "@vynn/reactivity";
import { markRef } from "@vynn/reactivity";
import { hasRegisteredOwnerNode, registerOwnerNode, removeManagedNode } from "./$cmpnt.util";
import { createChildAccessorSlot } from "./child-accessor";
import { getRenderHostOrUndefined } from "../host";
import { resolveElement, resolveSSRChild } from "./resolve-node";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";

const FOR_IDENTITY = Symbol("vynn.for.identity");
const FOR_ITEM_STATE = Symbol("vynn.for.item-state");
const FOR_ITEM_VALUE = Symbol("vynn.for.item-value");
const FOR_INDEX_STATE = Symbol("vynn.for.index-state");

/**
 * Adapts a reactive list item to the plain props-object contract expected by
 * a component passed directly to Array#map, e.g. items.map(Row).
 *
 * The proxy is created once per row. Property reads always resolve against the
 * current item value, so replacing an item at the same position does not
 * require recreating the component Owner.
 */
export function $forItemProps<T>(item: State<T>): T {
  const target = Object.create(null) as object;

  return new Proxy(target, {
    get(_target, property) {
      const current = item.value;
      return current == null
        ? undefined
        : Reflect.get(Object(current), property, current);
    },
    has(_target, property) {
      const current = item.value;
      return current != null && Reflect.has(Object(current), property);
    },
    ownKeys() {
      const current = item.value;
      return current == null ? [] : Reflect.ownKeys(Object(current));
    },
    getOwnPropertyDescriptor(_target, property) {
      const current = item.value;
      if (current == null) return undefined;

      const descriptor = Reflect.getOwnPropertyDescriptor(Object(current), property);
      return descriptor ? { ...descriptor, configurable: true } : undefined;
    },
    set(_target, property, value) {
      const current = item.value;
      return current != null && Reflect.set(Object(current), property, value, current);
    },
    deleteProperty(_target, property) {
      const current = item.value;
      return current != null && Reflect.deleteProperty(Object(current), property);
    },
    defineProperty(_target, property, descriptor) {
      const current = item.value;
      return current != null && Reflect.defineProperty(Object(current), property, descriptor);
    },
  }) as T;
}

type ForRow<T> = Owner & {
  [FOR_IDENTITY]?: unknown;
  [FOR_ITEM_STATE]?: State<T>;
  [FOR_ITEM_VALUE]?: T;
  [FOR_INDEX_STATE]?: State<number>;
};

type ForItemOwner<T> = ForRow<T> & Source & {
  value: T;
  [FOR_ITEM_VALUE]: T;
};

function getForRowValue<T>(this: ForItemOwner<T>): T {
  track(this);
  return this[FOR_ITEM_VALUE];
}

function setForRowValue<T>(this: ForItemOwner<T>, next: T): void {
  if (Object.is(this[FOR_ITEM_VALUE], next)) return;
  this[FOR_ITEM_VALUE] = next;
  notify(this);
}

/**
 * Reuse the row Owner as its reactive item source. Keyed and positional rows
 * already need a stable Owner; giving that same object the State source fields
 * avoids allocating a second object for every row.
 */
function createForItemState<T>(owner: ForRow<T>, value: T): State<T> {
  const source = owner as ForItemOwner<T>;

  // Observer slots are installed lazily by the graph when this row is read.
  source[FOR_ITEM_VALUE] = value;

  Object.defineProperty(source, "value", {
    configurable: true,
    enumerable: true,
    get: getForRowValue,
    set: setForRowValue,
  });

  return markRef<ForItemOwner<T>, T>(source, true) as State<T>;
}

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
  const itemState = entry[FOR_ITEM_STATE];
  delete entry[FOR_IDENTITY];
  delete entry[FOR_ITEM_STATE];
  // When the Owner is also the item State, keep its current value readable
  // for any stale accessor retained by user code, matching createStateValue.
  if (itemState !== (owner as unknown as State<unknown>)) delete entry[FOR_ITEM_VALUE];
  delete entry[FOR_INDEX_STATE];
}

// Map uses SameValueZero, while explicit list keys use Object.is semantics.
// Keep -0 and +0 distinct without penalizing the common identity path.

function getForNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getForNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertForNode(parent: Node, node: Node, before: Node | null): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (
    operations &&
    operations.isNode(parent) &&
    operations.isNode(node) &&
    (before === null || operations.isNode(before))
  ) {
    operations.insertBefore(parent, node, before);
    return;
  }
  parent.insertBefore(node, before);
}

function createForText(): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText("") : document.createTextNode("")) as Text;
}

/**
 * A list owns its structural range and row reconciliation. Row rendering and
 * nested child accessors keep their own lifecycle scopes below this owner.
 */
function createForListRange(
  read: () => JSX.Element,
  owner: Owner,
): JSX.Element {
  const start = createForText();
  const end = createForText();
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  let latestNodes: Node[] = [];
  let revision = 0;
  let disposed = false;

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      const nextNodes = resolveElement(read());
      latestNodes = nextNodes;

      for (const node of nextNodes) {
        if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
      }

      const currentRevision = ++revision;
      const commit = (): void => {
        if (disposed || owner.disposed || currentRevision !== revision) return;

        const parent = getForNodeParent(end);
        if (!parent || getForNodeParent(start) !== parent) return;

        let reference: Node = end;

        // Reconcile from right to left so existing keyed rows can move without
        // recreating their DOM or row Owners.
        for (let index = nextNodes.length - 1; index >= 0; index--) {
          const node = nextNodes[index]!;

          if (
            getForNodeParent(node) === parent &&
            getForNodeNextSibling(node) === reference
          ) {
            reference = node;
            continue;
          }

          insertForNode(parent, node, reference);
          reference = node;
        }

        const nextSet = new Set(nextNodes);
        const leftovers: Node[] = [];
        let current = getForNodeNextSibling(start);

        while (current && current !== end) {
          if (!nextSet.has(current)) leftovers.push(current);
          current = getForNodeNextSibling(current);
        }

        // Snapshot before disposal because a nested row cleanup can remove
        // more than one sibling from the live range.
        for (const node of leftovers) {
          if (getForNodeParent(node) === parent) {
            removeManagedNode(node, { scopeOwner: owner });
          }
        }
      };

      if (getForNodeParent(start) && getForNodeParent(start) === getForNodeParent(end)) {
        commit();
      } else {
        queueMicrotask(commit);
      }
    }),
  );

  getOwnerCleanups(owner).push(() => {
    disposed = true;
    revision++;

    const parent = getForNodeParent(start);
    if (parent && getForNodeParent(end) === parent) {
      const leftovers: Node[] = [];
      let current = getForNodeNextSibling(start);

      while (current && current !== end) {
        leftovers.push(current);
        current = getForNodeNextSibling(current);
      }

      for (const node of leftovers) {
        if (getForNodeParent(node) === parent) {
          removeManagedNode(node, { scopeOwner: owner, disposeOwners: false });
        }
      }
    }

    if (getForNodeParent(start)) {
      removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
    }
    if (getForNodeParent(end)) {
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
    }
  });

  return [start, ...latestNodes, end];
}

const negativeZeroIdentity = Symbol("vynn.for.negative-zero");

function normalizeIdentity(identity: unknown): unknown {
  return typeof identity === "number" && Object.is(identity, -0)
    ? negativeZeroIdentity
    : identity;
}

export function $for<T>(
  items: () => T[],
  each: (item: State<T>, index: number) => JSX.Element,
  getKey?: undefined,
  stableRow?: boolean,
  trackIndex?: boolean,
  trackItem?: boolean,
  trackRawItem?: boolean,
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: State<T>, index: State<number>) => JSX.Element,
  getKey: (item: T, index: number) => K,
  stableRow?: boolean,
  trackIndex?: boolean,
  trackItem?: boolean,
  trackRawItem?: boolean,
): JSX.Element;

export function $for<T>(
  items: () => T[],
  each: unknown,
  getKey?: (item: T, index: number) => unknown,
  stableRow = false,
  trackIndex = true,
  trackItem = true,
  trackRawItem = true,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const keyed = getKey !== undefined;
  let parentOwner = getOwner();

  const invokeEach = each as (
    item: T | State<T>,
    index: number | State<number>,
  ) => JSX.Element;
  const renderEach = (
    item: T | State<T>,
    index: number | State<number>,
  ): JSX.Element =>
    withDOMNamespace(namespace, () => invokeEach(item, index));

  const createRowNode = (
    item: T | State<T>,
    index: number | State<number>,
    owner: Owner,
  ): JSX.Element =>
    createChildAccessorSlot(
      () => renderEach(item, index),
      resolveElement,
      owner,
    );

  const createRow = (
    item: T,
    identity: unknown,
    index: number,
    outputNodes: JSX.Element[],
    outputIndex?: number,
  ): ForRow<T> => {
    // Each row is a lifecycle boundary. Effects and nested components must be
    // disposed when the row leaves the collection.
    const owner = createOwner(parentOwner, { identity: false });
    const entry = owner as ForRow<T>;
    setOwnerDisposeCallback(owner, releaseForRow, false);

    try {
      return runWithOwner(owner, () => {
        const itemState = trackItem ? createForItemState(entry, item) : undefined;
        const indexState = keyed && trackIndex ? createStateValue(index) : undefined;
        const renderedItem = itemState ?? item;
        const renderedIndex = indexState ?? index;

        entry[FOR_IDENTITY] = identity;
        entry[FOR_ITEM_STATE] = itemState;
        if (!itemState && trackRawItem) entry[FOR_ITEM_VALUE] = item;
        entry[FOR_INDEX_STATE] = indexState;

        const rendered = stableRow
          ? renderEach(renderedItem, renderedIndex)
          : createRowNode(renderedItem, renderedIndex, owner);

        if (stableRow) registerRenderedNodes(rendered, owner);

        if (outputIndex === undefined) outputNodes.push(rendered);
        else outputNodes[outputIndex] = rendered;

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

  const updateRow = (
    entry: ForRow<T>,
    item: T,
    identity: unknown,
    index: number,
  ): void => {
    entry[FOR_IDENTITY] = identity;

    const itemState = entry[FOR_ITEM_STATE];
    if (itemState) {
      if (!Object.is(itemState.value, item)) itemState.value = item;
    } else if (trackRawItem) {
      entry[FOR_ITEM_VALUE] = item;
    }

    const indexState = entry[FOR_INDEX_STATE];
    if (indexState && indexState.value !== index) indexState.value = index;
  };

  if (import.meta.env.SSR) {
    return resolveSSRChild(() => {
      const values = items();

      return values.map((item, index) => {
        const itemValue = trackItem ? createStateValue(item) : item;
        const indexValue = keyed && trackIndex ? createStateValue(index) : index;
        return renderEach(itemValue, indexValue);
      });
    }) as unknown as JSX.Element;
  }

  const listOwner = createOwner(parentOwner, { identity: false });
  parentOwner = listOwner;

  let result: JSX.Element[] = [];
  let oldEntries: ForRow<T>[] = [];
  let itemBuffer: T[] = [];
  let identityBuffer: unknown[] = [];
  let duplicateIdentities: Set<unknown> | undefined;
  let initialized = false;

  const getListValue = () => {
    const newItems = items();
    const newLength = newItems.length;

    // Snapshot each reactive slot exactly once. All subsequent key selection
    // and reconciliation reads use this reusable plain array.
    itemBuffer.length = newLength;
    for (let index = 0; index < newLength; index++) {
      itemBuffer[index] = newItems[index]!;
    }

    // Read custom keys while tracking so changes to reactive key properties
    // invalidate reconciliation. The diff itself runs untracked.
    const newIdentities = keyed ? identityBuffer : undefined;

    if (newIdentities) {
      // Keep one reusable key buffer per list instead of allocating a fresh
      // identity array on every reactive update.
      newIdentities.length = newLength;
      for (let index = 0; index < newLength; index++) {
        newIdentities[index] = getKey!(itemBuffer[index]!, index);
      }
    }

    if (keyed && import.meta.env.DEV) {
      const seen = (duplicateIdentities ??= new Set<unknown>());
      seen.clear();

      for (const identity of newIdentities!) {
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
      // Initial render.
      if (!initialized) {
        const entries: ForRow<T>[] = [];
        const nodes: JSX.Element[] = [];

        try {
          for (let index = 0; index < newLength; index++) {
            const entry = createRow(
              itemBuffer[index]!,
              keyed ? newIdentities![index] : index,
              index,
              nodes,
            );
            entries.push(entry);
          }
        } catch (cause) {
          const cleanupErrors: unknown[] = [];
          for (let index = entries.length - 1; index >= 0; index--) {
            try {
              disposeOwner(entries[index]!);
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
       * Default mode is positional, equivalent to index-keyed rows:
       * existing slots retain their row Owners and receive the new item value.
       * No identity Map or key buffer is needed.
       */
      if (!keyed) {
        const oldLength = oldEntries.length;
        const sharedLength = Math.min(oldLength, newLength);
        let needsStructureUpdate = oldLength !== newLength;

        // When the compiler cannot expose an item accessor (for example, an
        // unsupported destructuring pattern or direct component callback),
        // replace only the affected row if its positional value changes.
        if (!trackItem && trackRawItem && !needsStructureUpdate) {
          for (let index = 0; index < sharedLength; index++) {
            if (!Object.is(oldEntries[index]![FOR_ITEM_VALUE], itemBuffer[index])) {
              needsStructureUpdate = true;
              break;
            }
          }
        }

        if (!needsStructureUpdate) {
          if (trackItem) {
            for (let index = 0; index < sharedLength; index++) {
              updateRow(oldEntries[index]!, itemBuffer[index]!, index, index);
            }
          }
          return;
        }

        const entries: ForRow<T>[] = [];
        const nodes: JSX.Element[] = [];
        const createdEntries: ForRow<T>[] = [];
        const removedEntries: ForRow<T>[] = [];

        try {
          for (let index = 0; index < sharedLength; index++) {
            const previous = oldEntries[index]!;
            const item = itemBuffer[index]!;

            if (!trackItem && trackRawItem && !Object.is(previous[FOR_ITEM_VALUE], item)) {
              const entry = createRow(item, index, index, nodes);
              createdEntries.push(entry);
              removedEntries.push(previous);
              entries.push(entry);
            } else {
              updateRow(previous, item, index, index);
              entries.push(previous);
              nodes.push(result[index]!);
            }
          }

          for (let index = sharedLength; index < newLength; index++) {
            const entry = createRow(itemBuffer[index]!, index, index, nodes);
            createdEntries.push(entry);
            entries.push(entry);
          }

          for (let index = newLength; index < oldLength; index++) {
            removedEntries.push(oldEntries[index]!);
          }
        } catch (cause) {
          const cleanupErrors: unknown[] = [];
          for (let index = createdEntries.length - 1; index >= 0; index--) {
            try {
              disposeOwner(createdEntries[index]!);
            } catch (cleanupCause) {
              cleanupErrors.push(cleanupCause);
            }
          }

          if (cleanupErrors.length > 0) {
            throw new AggregateError(
              [cause, ...cleanupErrors],
              "[Vynn] A positional list update failed and cleanup of new rows also failed.",
            );
          }
          throw cause;
        }

        oldEntries = entries;
        result = nodes;
        disposeOwners(
          removedEntries,
          "[Vynn] Multiple positional list entry cleanups failed.",
        );
        return;
      }

      /*
       * Explicit-key mode follows custom identity. First retain the longest
       * common prefix and suffix, then diff only the changed middle window.
       */
      const oldLength = oldEntries.length;
      let prefix = 0;
      const sharedLength = Math.min(oldLength, newLength);

      while (
        prefix < sharedLength &&
        Object.is(
          normalizeIdentity(oldEntries[prefix]![FOR_IDENTITY]),
          normalizeIdentity(newIdentities![prefix]),
        )
      ) {
        prefix++;
      }

      let suffix = 0;
      while (
        suffix < oldLength - prefix &&
        suffix < newLength - prefix &&
        Object.is(
          normalizeIdentity(oldEntries[oldLength - suffix - 1]![FOR_IDENTITY]),
          normalizeIdentity(newIdentities![newLength - suffix - 1]),
        )
      ) {
        suffix++;
      }

      // No structural change: update same-key item accessors without building
      // new arrays, a Map, or temporary row buckets.
      if (prefix === oldLength && prefix === newLength) {
        for (let index = 0; index < newLength; index++) {
          updateRow(oldEntries[index]!, itemBuffer[index]!, newIdentities![index], index);
        }
        return;
      }

      const nextEntries = new Array<ForRow<T>>(newLength);
      const nextNodes = new Array<JSX.Element>(newLength);

      for (let index = 0; index < prefix; index++) {
        const entry = oldEntries[index]!;
        updateRow(entry, itemBuffer[index]!, newIdentities![index], index);
        nextEntries[index] = entry;
        nextNodes[index] = result[index]!;
      }

      for (let offset = 0; offset < suffix; offset++) {
        const oldIndex = oldLength - suffix + offset;
        const newIndex = newLength - suffix + offset;
        const entry = oldEntries[oldIndex]!;
        updateRow(entry, itemBuffer[newIndex]!, newIdentities![newIndex], newIndex);
        nextEntries[newIndex] = entry;
        nextNodes[newIndex] = result[oldIndex]!;
      }

      // Index the old changed window only. Unique identities store a single
      // old index; duplicate identities promote to a FIFO bucket.
      const oldByIdentity = new Map<unknown, ForIdentityEntry>();

      for (let index = prefix; index < oldLength - suffix; index++) {
        const identity = normalizeIdentity(oldEntries[index]![FOR_IDENTITY]);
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

      const createdEntries: ForRow<T>[] = [];

      try {
        for (let index = prefix; index < newLength - suffix; index++) {
          const item = itemBuffer[index]!;
          const identity = newIdentities![index];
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
            updateRow(entry, item, identity, index);
            nextEntries[index] = entry;
            nextNodes[index] = result[oldIndex]!;
          } else {
            const entry = createRow(item, identity, index, nextNodes, index);
            createdEntries.push(entry);
            nextEntries[index] = entry;
          }
        }
      } catch (cause) {
        const cleanupErrors: unknown[] = [];
        for (let index = createdEntries.length - 1; index >= 0; index--) {
          try {
            disposeOwner(createdEntries[index]!);
          } catch (cleanupCause) {
            cleanupErrors.push(cleanupCause);
          }
        }

        if (cleanupErrors.length > 0) {
          throw new AggregateError(
            [cause, ...cleanupErrors],
            "[Vynn] A keyed list update failed and cleanup of new rows also failed.",
          );
        }
        throw cause;
      }

      const removedEntries: ForRow<T>[] = [];
      for (const entry of oldByIdentity.values()) {
        if (typeof entry === "number") {
          removedEntries.push(oldEntries[entry]!);
        } else {
          for (let index = entry.nextIndex; index < entry.entries.length; index++) {
            removedEntries.push(oldEntries[entry.entries[index]!]!);
          }
        }
      }

      oldEntries = nextEntries;
      result = nextNodes;
      disposeOwners(
        removedEntries,
        "[Vynn] Multiple removed list entry cleanups failed.",
      );
    });

    return result;
  };

  const value = runWithOwner(listOwner, () => $computed(getListValue));
  return createForListRange(() => value.value, listOwner);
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
