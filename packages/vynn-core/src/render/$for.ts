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
import { node, notify, track, type Source } from "../reactivity/graph";
import { untrack } from "../reactivity/effect";
import { $renderEffectInternal } from "../reactivity/effect";
import { createStateValue, type State } from "../reactivity/state";
import { REF, WRITABLE_REF } from "../reactivity/ref";
import { createRenderSlotAccessor } from "./render-slot";
import { getCurrentDOMNamespace, withDOMNamespaceTwo } from "./namespace";
import { resolveSSRChild } from "./resolve-node";

const FOR_ITEM_VALUE = Symbol("vynn.for.item-value");
const FOR_INDEX_STATE = Symbol("vynn.for.index-state");
const FOR_OWNER_OPTIONS = { identity: false } as const;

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

// Reuse these immutable descriptors for every row. The public ref shape stays
// unchanged: an own, enumerable value accessor and non-enumerable ref brands.
const FOR_ITEM_STATE_DESCRIPTORS: PropertyDescriptorMap = {
  value: {
    configurable: true,
    enumerable: true,
    get: getForRowValue,
    set: setForRowValue,
  },
  [REF]: { value: true },
  [WRITABLE_REF]: { value: true },
};

/**
 * Reuse the row Owner as its reactive item source. Keyed and positional rows
 * already need a stable Owner; giving that same object the State source fields
 * avoids allocating a second object for every row.
 */
function createForItemState<T>(owner: ForRow<T>, value: T): State<T> {
  const source = owner as ForItemOwner<T>;

  // Observer slots are installed lazily by the graph when this row is read.
  source[FOR_ITEM_VALUE] = value;

  // Define the accessor and both brands in one native operation without
  // allocating a separate State source for the row.
  Object.defineProperties(source, FOR_ITEM_STATE_DESCRIPTORS);

  return source as unknown as State<T>;
}

type ForBucket = {
  entries: number[];
  nextIndex: number;
};

type ForIdentityEntry = number | ForBucket;

function releaseForRow(owner: Owner): void {
  const entry = owner as ForRow<unknown>;
  // A tracked row Owner is also its item State. Keep the value available to
  // stale accessors; only raw-item bookkeeping needs to be released.
  if (!("value" in owner)) delete entry[FOR_ITEM_VALUE];
  delete entry[FOR_INDEX_STATE];
}

// Map uses SameValueZero, while explicit list keys use Object.is semantics.
// Keep -0 and +0 distinct without penalizing the common identity path.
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
  warnMissingKey?: boolean,
  stableRow?: boolean,
  trackIndex?: boolean,
  trackItem?: boolean,
  trackRawItem?: boolean,
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: State<T>, index: State<number>) => JSX.Element,
  getKey: (item: T, index: number) => K,
  warnMissingKey?: boolean,
  stableRow?: boolean,
  trackIndex?: boolean,
  trackItem?: boolean,
  trackRawItem?: boolean,
): JSX.Element;

export function $for<T>(
  items: () => T[],
  each: unknown,
  getKey?: (item: T, index: number) => unknown,
  warnMissingKey = false,
  stableRow = false,
  trackIndex = true,
  trackItem = true,
  trackRawItem = true,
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
    index: number | State<number>,
  ) => JSX.Element;
  const renderEach = (
    item: T | State<T>,
    index: number | State<number>,
  ): JSX.Element => withDOMNamespaceTwo(namespace, invokeEach, item, index);

  const createRowNode = (
    item: T | State<T>,
    index: number | State<number>,
    owner: Owner,
  ): JSX.Element => {
    // Keep the row factory in its own render computation. It tracks only
    // synchronous reads made by the callback: direct item/index reads rebuild
    // the row, while nested $insert bindings update in place without
    // re-running the component factory when the list shape changes.
    const renderSource = node();
    let rendered: JSX.Element;

    $renderEffectInternal(() => {
      rendered = renderEach(item, index);
      notify(renderSource);
    });

    return createRenderSlotAccessor(
      () => {
        track(renderSource);
        return rendered;
      },
      () => ({ owner }),
    ) as unknown as JSX.Element;
  };

  // One initializer is shared by every row in this list. The item is
  // passed as its receiver, while the active Owner and row index come from
  // the execution context. This avoids both a per-row closure and temporary
  // property writes on the Owner.
  let activeRowIndex = 0;
  const renderRowInOwner = function (this: T): JSX.Element {
    const owner = getOwner() as ForRow<T>;
    const index = activeRowIndex;
    const itemState = trackItem ? createForItemState(owner, this) : undefined;
    if (!itemState && trackRawItem) owner[FOR_ITEM_VALUE] = this;
    const indexState = keyed && trackIndex ? createStateValue(index) : undefined;

    if (indexState) owner[FOR_INDEX_STATE] = indexState;

    return stableRow
      ? renderEach(itemState ?? this, indexState ?? index)
      : createRowNode(itemState ?? this, indexState ?? index, owner);
  };

  const createRow = (
    item: T,
    index: number,
    outputNodes: JSX.Element[],
    outputIndex?: number,
  ): ForRow<T> => {
    // Each row is a lifecycle boundary. Effects and nested components must be
    // disposed when the row leaves the collection.
    const owner = createOwner(parentOwner, FOR_OWNER_OPTIONS);
    const entry = owner as ForRow<T>;
    // Positional tracked rows reuse the Owner itself as the item State and
    // carry no other row metadata that needs releasing on disposal.
    if ((keyed && trackIndex) || (!trackItem && trackRawItem)) {
      setOwnerDisposeCallback(owner, releaseForRow, false);
    }

    let rendered: JSX.Element;
    const previousRowIndex = activeRowIndex;
    activeRowIndex = index;
    try {
      try {
        rendered = runWithOwner(owner, renderRowInOwner, item);
      } finally {
        activeRowIndex = previousRowIndex;
      }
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

    if (outputIndex === undefined) outputNodes.push(rendered);
    else outputNodes[outputIndex] = rendered;

    return entry;
  };

  const updateRow = (
    entry: ForRow<T>,
    item: T,
    index: number,
  ): void => {
    if (trackItem) {
      setForRowValue.call(entry as ForItemOwner<T>, item);
    } else if (trackRawItem) {
      entry[FOR_ITEM_VALUE] = item;
    }

    const indexState = entry[FOR_INDEX_STATE];
    if (indexState && indexState.value !== index) indexState.value = index;
  };

  if (import.meta.env.SSR) {
    return resolveSSRChild(() => {
      const values = items();
      warnAboutMissingKey(values.length);

      return values.map((item, index) => {
        const itemValue = trackItem ? createStateValue(item) : item;
        const indexValue = keyed && trackIndex ? createStateValue(index) : index;
        return renderEach(itemValue, indexValue);
      });
    }) as unknown as JSX.Element;
  }

  const listOwner = createOwner(parentOwner, FOR_OWNER_OPTIONS);
  parentOwner = listOwner;

  let result: JSX.Element[] = [];
  let oldEntries: ForRow<T>[] = [];
  let itemBuffer: T[] = [];
  let identityBuffer: unknown[] = [];
  let oldIdentities: unknown[] = [];
  let duplicateIdentities: Set<unknown> | undefined;
  let initialized = false;

  // Like Solid's bound mapArray updater, keep the reconciliation callback
  // stable across list updates instead of allocating a fresh closure per pass.
  let currentLength = 0;
  const reconcileRows = () => {
    const newLength = currentLength;
    const newIdentities = keyed ? identityBuffer : undefined;
    // Initial render.
    if (!initialized) {
      const entries: ForRow<T>[] = [];
      const nodes: JSX.Element[] = [];

      try {
        for (let index = 0; index < newLength; index++) {
          const entry = createRow(itemBuffer[index]!, index, nodes);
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
      if (keyed) {
        const recycled = oldIdentities;
        oldIdentities = newIdentities!;
        recycled.length = 0;
        identityBuffer = recycled;
      }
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
      const replaceRawRows = !trackItem && trackRawItem;

      // Tail truncation does not need row staging or a manual output-array
      // rebuild. Keep the surviving Owners, update their item sources, and let
      // the native array operations handle the two retained prefixes.
      if (newLength < oldLength && !replaceRawRows) {
        if (trackItem) {
          for (let index = 0; index < newLength; index++) {
            updateRow(oldEntries[index]!, itemBuffer[index]!, index);
          }
        }

        const nextNodes = result.slice(0, newLength);
        const removedEntries = oldEntries.splice(newLength);
        result = nextNodes;
        disposeOwners(
          removedEntries,
          "[Vynn] Multiple positional list entry cleanups failed.",
        );
        return;
      }

      // Stage only positional rows that are genuinely new: changed raw-item
      // rows and the appended tail. Retained row Owners stay in their live
      // array, matching mapArray's index-mode bookkeeping.
      let createdEntries: ForRow<T>[] | undefined;
      let createdNodes: JSX.Element[] | undefined;
      let replacedIndexes: number[] | undefined;

      try {
        if (replaceRawRows) {
          for (let index = 0; index < sharedLength; index++) {
            if (Object.is(oldEntries[index]![FOR_ITEM_VALUE], itemBuffer[index])) {
              continue;
            }

            const nodes = (createdNodes ??= []);
            const slot = createdEntries?.length ?? 0;
            const entry = createRow(itemBuffer[index]!, index, nodes, slot);
            (createdEntries ??= []).push(entry);
            (replacedIndexes ??= []).push(index);
          }
        }

        for (let index = sharedLength; index < newLength; index++) {
          const nodes = (createdNodes ??= []);
          const slot = createdEntries?.length ?? 0;
          const entry = createRow(itemBuffer[index]!, index, nodes, slot);
          (createdEntries ??= []).push(entry);
        }
      } catch (cause) {
        const cleanupErrors: unknown[] = [];
        for (let index = (createdEntries?.length ?? 0) - 1; index >= 0; index--) {
          try {
            disposeOwner(createdEntries![index]!);
          } catch (cleanupCause) {
            cleanupErrors.push(cleanupCause);
          }
        }

        if (cleanupErrors.length > 0) {
          throw new AggregateError(
            [cause, ...cleanupErrors],
            "[Vynn] A positional list update failed and cleanup of staged rows also failed.",
          );
        }
        throw cause;
      }

      const needsStructureUpdate =
        oldLength !== newLength || (createdEntries?.length ?? 0) > 0;

      if (!needsStructureUpdate) {
        if (trackItem) {
          for (let index = 0; index < sharedLength; index++) {
            updateRow(oldEntries[index]!, itemBuffer[index]!, index);
          }
        }
        return;
      }

      // The mapped array is the computed's change signal, so create a fresh
      // result for structural edits. In contrast, the Owner array is updated
      // in place and retains every unaffected positional row.
      const nextNodes = new Array<JSX.Element>(newLength);
      let removedEntries: ForRow<T>[] | undefined;
      let createdIndex = 0;
      let replacementIndex = 0;

      for (let index = 0; index < sharedLength; index++) {
        if (replacedIndexes?.[replacementIndex] === index) {
          (removedEntries ??= []).push(oldEntries[index]!);
          oldEntries[index] = createdEntries![createdIndex]!;
          nextNodes[index] = createdNodes![createdIndex]!;
          createdIndex++;
          replacementIndex++;
        } else {
          const entry = oldEntries[index]!;
          if (trackItem) updateRow(entry, itemBuffer[index]!, index);
          nextNodes[index] = result[index]!;
        }
      }

      for (let index = sharedLength; index < newLength; index++) {
        oldEntries.push(createdEntries![createdIndex]!);
        nextNodes[index] = createdNodes![createdIndex]!;
        createdIndex++;
      }

      for (let index = newLength; index < oldLength; index++) {
        (removedEntries ??= []).push(oldEntries[index]!);
      }

      oldEntries.length = newLength;
      result = nextNodes;

      if (removedEntries) {
        disposeOwners(
          removedEntries,
          "[Vynn] Multiple positional list entry cleanups failed.",
        );
      }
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
        normalizeIdentity(oldIdentities[prefix]),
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
        normalizeIdentity(oldIdentities[oldLength - suffix - 1]),
        normalizeIdentity(newIdentities![newLength - suffix - 1]),
      )
    ) {
      suffix++;
    }

    // No structural change: update same-key item accessors without building
    // new arrays, a Map, or temporary row buckets.
    if (prefix === oldLength && prefix === newLength) {
      for (let index = 0; index < newLength; index++) {
        updateRow(oldEntries[index]!, itemBuffer[index]!, index);
      }
      const recycled = oldIdentities;
      oldIdentities = newIdentities!;
      recycled.length = 0;
      identityBuffer = recycled;
      return;
    }

    // Appending preserves the entire old keyed prefix. Skip the old-window
    // Map and nextEntries allocation; only the new row Owners need staging.
    if (prefix === oldLength && newLength > oldLength) {
      for (let index = 0; index < oldLength; index++) {
        updateRow(oldEntries[index]!, itemBuffer[index]!, index);
      }

      const nextNodes = result.slice();
      const createdEntries: ForRow<T>[] = [];

      try {
        for (let index = oldLength; index < newLength; index++) {
          const entry = createRow(itemBuffer[index]!, index, nextNodes);
          createdEntries.push(entry);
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
            "[Vynn] A keyed append failed and cleanup of staged rows also failed.",
          );
        }
        throw cause;
      }

      for (const entry of createdEntries) oldEntries.push(entry);
      result = nextNodes;

      const recycled = oldIdentities;
      oldIdentities = newIdentities!;
      recycled.length = 0;
      identityBuffer = recycled;
      return;
    }

    // Only the changed middle window needs Owner staging. The retained
    // prefix/suffix stay in the existing array and are committed in place
    // after every newly-created row has rendered successfully.
    const oldWindowLength = oldLength - prefix - suffix;
    const newWindowLength = newLength - prefix - suffix;
    const nextEntries = new Array<ForRow<T>>(newWindowLength);
    const nextNodes = new Array<JSX.Element>(newLength);

    for (let index = 0; index < prefix; index++) {
      const entry = oldEntries[index]!;
      updateRow(entry, itemBuffer[index]!, index);
      nextNodes[index] = result[index]!;
    }

    for (let offset = 0; offset < suffix; offset++) {
      const oldIndex = oldLength - suffix + offset;
      const newIndex = newLength - suffix + offset;
      const entry = oldEntries[oldIndex]!;
      updateRow(entry, itemBuffer[newIndex]!, newIndex);
      nextNodes[newIndex] = result[oldIndex]!;
    }

    let removedEntries: ForRow<T>[] | undefined;
    let usedPureRemoval = false;

    // Solid's mapArray fast path: if the new changed window is an ordered
    // subsequence of the old one, retain the survivors directly and skip the
    // identity Map. Do not mutate row state until the whole subsequence matches;
    // otherwise the general path below handles reorders/replacements.
    if (newWindowLength < oldWindowLength) {
      const stagedRemoved: ForRow<T>[] = [];
      let oldIndex = prefix;
      let matches = true;

      for (let newIndex = prefix; newIndex < newLength - suffix; newIndex++) {
        const identity = normalizeIdentity(newIdentities![newIndex]);

        while (
          oldIndex < oldLength - suffix &&
          !Object.is(normalizeIdentity(oldIdentities[oldIndex]), identity)
        ) {
          stagedRemoved.push(oldEntries[oldIndex]!);
          oldIndex++;
        }

        if (oldIndex >= oldLength - suffix) {
          matches = false;
          break;
        }

        nextEntries[newIndex - prefix] = oldEntries[oldIndex]!;
        nextNodes[newIndex] = result[oldIndex]!;
        oldIndex++;
      }

      if (matches) {
        for (let newIndex = prefix; newIndex < newLength - suffix; newIndex++) {
          updateRow(
            nextEntries[newIndex - prefix]!,
            itemBuffer[newIndex]!,
            newIndex,
          );
        }

        for (; oldIndex < oldLength - suffix; oldIndex++) {
          stagedRemoved.push(oldEntries[oldIndex]!);
        }

        removedEntries = stagedRemoved;
        usedPureRemoval = true;
      }
    }

    if (!usedPureRemoval) {
      // Index only the old changed window. Unique identities store a single
      // old index; duplicate identities promote to a FIFO bucket.
      const oldByIdentity = new Map<unknown, ForIdentityEntry>();

      for (let index = prefix; index < oldLength - suffix; index++) {
        const identity = normalizeIdentity(oldIdentities[index]);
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
            updateRow(entry, item, index);
            nextEntries[index - prefix] = entry;
            nextNodes[index] = result[oldIndex]!;
          } else {
            const entry = createRow(item, index, nextNodes, index);
            createdEntries.push(entry);
            nextEntries[index - prefix] = entry;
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

      removedEntries = [];
      for (const entry of oldByIdentity.values()) {
        if (typeof entry === "number") {
          removedEntries.push(oldEntries[entry]!);
        } else {
          for (let index = entry.nextIndex; index < entry.entries.length; index++) {
            removedEntries.push(oldEntries[entry.entries[index]!]!);
          }
        }
      }
    }

    // Commit the staged row window into the existing Owner array. Shift
    // the retained suffix from the safe side so no second full-length
    // Owner array is needed for appends, removals, or middle edits.
    if (newWindowLength > oldWindowLength) {
      oldEntries.length = newLength;
      for (let offset = suffix - 1; offset >= 0; offset--) {
        oldEntries[newLength - suffix + offset] =
          oldEntries[oldLength - suffix + offset]!;
      }
    } else if (newWindowLength < oldWindowLength) {
      for (let offset = 0; offset < suffix; offset++) {
        oldEntries[newLength - suffix + offset] =
          oldEntries[oldLength - suffix + offset]!;
      }
      oldEntries.length = newLength;
    }

    for (let offset = 0; offset < newWindowLength; offset++) {
      oldEntries[prefix + offset] = nextEntries[offset]!;
    }

    result = nextNodes;
    const recycled = oldIdentities;
    oldIdentities = newIdentities!;
    recycled.length = 0;
    identityBuffer = recycled;
    disposeOwners(
      removedEntries!,
      "[Vynn] Multiple removed list entry cleanups failed.",
    );

  };

  const getListValue = () => {
    const newItems = items();
    const newLength = newItems.length;
    currentLength = newLength;
    warnAboutMissingKey(newLength);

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

    untrack(reconcileRows);

    return result;
  };

  const value = runWithOwner(listOwner, () => $computed(getListValue));
  return createRenderSlotAccessor(
    () => value.value,
    () => ({ owner: listOwner, disposesRemovedOwners: true }),
  ) as unknown as JSX.Element;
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
