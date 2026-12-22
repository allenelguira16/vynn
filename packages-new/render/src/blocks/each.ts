import {
  createOwner,
  createStateValue,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  markRef,
  notify,
  runWithOwner,
  track,
  untrack,
  $renderEffectInternal,
  type Owner,
  type Source,
  type State
} from "@vynn-new/reactivity";
import {
  clearHydrationRemainder,
  createHydrationCursorForRange,
  getHydrationCursor,
  withHydrationCursor
} from "../hydration/cursor.js";
import { appendValue, type RenderValue } from "../dom/nodes.js";
import {
  clearDOMRangeContents,
  createDOMRange,
  createDOMRangeFromAnchor,
  disposeDOMRange,
  moveDOMRange,
  type DOMRange
} from "../dom/range.js";

const ROW_STATE_VALUE = Symbol("vynn.next.each.row-state-value");
const negativeZeroKey = Symbol("vynn.next.each.negative-zero");

type OwnerState<T> = Owner & Source & {
  [ROW_STATE_VALUE]: T;
  value: T;
};

interface EachRow<T, K> {
  readonly range: DOMRange;
  readonly owner: Owner;
  readonly itemState: State<T> | null;
  readonly indexState: State<number> | null;
  itemValue: T;
  indexValue: number;
  key: K;
  retained: boolean;
}

export interface EachBlock {
  readonly range: DOMRange;
  dispose(): void;
}

export interface EachBlockOptions<T, K = unknown> {
  readonly key?: (item: T, index: number) => K;
  /** False when scope analysis proves the row never reads its item. */
  readonly trackItem?: boolean;
  /** False when scope analysis proves the row never reads its index. */
  readonly trackIndex?: boolean;
  readonly before?: Node | null;
  /** Existing template placeholder used as the block start. */
  readonly anchor?: Comment;
}

function normalizeKey(key: unknown): unknown {
  return typeof key === "number" && Object.is(key, -0) ? negativeZeroKey : key;
}

function getOwnerStateValue<T>(this: OwnerState<T>): T {
  track(this);
  return this[ROW_STATE_VALUE];
}

function setOwnerStateValue<T>(this: OwnerState<T>, next: T): void {
  if (Object.is(this[ROW_STATE_VALUE], next)) return;
  this[ROW_STATE_VALUE] = next;
  notify(this);
}

/**
 * Reuses the row Owner object as its primary reactive Source. This is the
 * same low-object-count technique used by Vynn's current $for implementation:
 * a tracked item does not need a separate State allocation.
 */
function createOwnerState<T>(owner: Owner, value: T): State<T> {
  const source = owner as OwnerState<T>;
  source[ROW_STATE_VALUE] = value;

  Object.defineProperty(source, "value", {
    configurable: true,
    enumerable: true,
    get: getOwnerStateValue,
    set: setOwnerStateValue
  });

  return markRef<OwnerState<T>, T>(source, true) as State<T>;
}

function updateRow<T, K>(
  row: EachRow<T, K>,
  item: T,
  index: number,
  key: K
): void {
  const itemChanged = !Object.is(row.itemValue, item);
  const indexChanged = row.indexValue !== index;

  row.key = key;
  row.itemValue = item;
  row.indexValue = index;

  // Do not read Source.value inside the parent list computation. Doing so
  // would subscribe the list to every row and defeat the row-level graph.
  if (itemChanged && row.itemState) row.itemState.value = item;
  if (indexChanged && row.indexState) row.indexState.value = index;
}

function createRow<T, K>(
  owner: Owner,
  parent: Node,
  listRange: DOMRange,
  item: T,
  index: number,
  key: K,
  render: (item: () => T, index: () => number) => RenderValue,
  trackItem: boolean,
  trackIndex: boolean
): EachRow<T, K> {
  const rowOwner = createOwner(owner, { identity: false });

  try {
    return runWithOwner(rowOwner, () => {
      const itemState = trackItem ? createOwnerState(rowOwner, item) : null;
      const indexState = trackIndex
        ? trackItem
          ? createStateValue(index)
          : createOwnerState(rowOwner, index)
        : null;

      const activeCursor = getHydrationCursor();
      const rendered = activeCursor
        ? render(
            () => itemState ? itemState.value : item,
            () => indexState ? indexState.value : index
          )
        : undefined;
      const range = createDOMRange(parent, activeCursor?.current ?? listRange.end);
      const row: EachRow<T, K> = {
        range,
        owner: rowOwner,
        itemState,
        indexState,
        itemValue: item,
        indexValue: index,
        key,
        retained: false
      };

      getOwnerCleanups(rowOwner).push(() => disposeDOMRange(range));

      try {
        const value = activeCursor
          ? rendered!
          : render(
              () => row.itemState ? row.itemState.value : row.itemValue,
              () => row.indexState ? row.indexState.value : row.indexValue
            );
        appendValue(parent, value, range.end);
      } catch (cause) {
        disposeOwner(rowOwner);
        throw cause;
      }

      return row;
    });
  } catch (cause) {
    if (!rowOwner.disposed) disposeOwner(rowOwner);
    throw cause;
  }
}

function moveRows<T, K>(
  rows: readonly EachRow<T, K>[],
  parent: Node,
  end: Node
): void {
  let cursor: Node | null = end;

  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!;
    if (row.range.end.nextSibling !== cursor) {
      moveDOMRange(row.range, parent, cursor);
    }
    cursor = row.range.start;
  }
}

type RowBucket = {
  readonly indices: number[];
  next: number;
};

/**
 * Compiler-oriented list block. Positional lists retain slots without a key
 * Map. Keyed lists retain row Owners and DOM ranges, diff only the unmatched
 * middle window, and move contiguous ranges from right to left.
 *
 * The row Owner doubles as the item Source whenever item tracking is needed.
 * A second Source is created only when both item and index need independent
 * tracking. Key snapshots are reused across updates.
 */
export function eachBlock<T, K = unknown>(
  parent: Node,
  items: () => readonly T[],
  render: (item: () => T, index: () => number) => RenderValue,
  options: EachBlockOptions<T, K> = {}
): EachBlock {
  const range = options.anchor
    ? createDOMRangeFromAnchor(options.anchor)
    : createDOMRange(parent, options.before ?? null);
  const owner = createOwner(getOwner(), { identity: false });
  const keyOf = options.key;
  const trackItem = options.trackItem ?? true;
  const trackIndex = options.trackIndex ?? false;

  let rows: EachRow<T, K>[] = [];
  const keyBuffer: K[] = [];
  let initialized = false;
  let currentParent = parent;
  let disposed = false;

  getOwnerCleanups(owner).push(() => {
    for (const row of rows) {
      if (!row.owner.disposed) disposeOwner(row.owner);
    }
    rows = [];
    disposeDOMRange(range);
  });

  const create = (item: T, index: number, key: K): EachRow<T, K> =>
    createRow(
      owner,
      currentParent,
      range,
      item,
      index,
      key,
      render,
      trackItem,
      trackIndex
    );

  const reconcilePositional = (nextItems: readonly T[]): void => {
    const oldLength = rows.length;
    const newLength = nextItems.length;
    const sharedLength = Math.min(oldLength, newLength);

    for (let index = 0; index < sharedLength; index++) {
      updateRow(rows[index]!, nextItems[index]!, index, index as K);
    }

    for (let index = sharedLength; index < newLength; index++) {
      rows.push(create(nextItems[index]!, index, index as K));
    }

    if (newLength < oldLength) {
      for (let index = newLength; index < oldLength; index++) {
        const row = rows[index]!;
        if (!row.owner.disposed) disposeOwner(row.owner);
      }
      rows.length = newLength;
    }
  };

  const reconcileKeyed = (nextItems: readonly T[]): void => {
    const newLength = nextItems.length;
    const oldLength = rows.length;

    let prefix = 0;
    const sharedLength = Math.min(oldLength, newLength);

    while (
      prefix < sharedLength &&
      Object.is(
        normalizeKey(rows[prefix]!.key),
        normalizeKey(keyBuffer[prefix])
      )
    ) {
      prefix++;
    }

    let suffix = 0;
    while (
      suffix < oldLength - prefix &&
      suffix < newLength - prefix &&
      Object.is(
        normalizeKey(rows[oldLength - suffix - 1]!.key),
        normalizeKey(keyBuffer[newLength - suffix - 1])
      )
    ) {
      suffix++;
    }

    if (prefix === oldLength && prefix === newLength) {
      for (let index = 0; index < newLength; index++) {
        updateRow(rows[index]!, nextItems[index]!, index, keyBuffer[index]!);
      }
      return;
    }

    const nextRows = new Array<EachRow<T, K>>(newLength);

    for (let index = 0; index < prefix; index++) {
      const row = rows[index]!;
      row.retained = true;
      nextRows[index] = row;
    }

    for (let offset = 0; offset < suffix; offset++) {
      const oldIndex = oldLength - suffix + offset;
      const newIndex = newLength - suffix + offset;
      const row = rows[oldIndex]!;
      row.retained = true;
      nextRows[newIndex] = row;
    }

    const oldByKey = new Map<unknown, RowBucket>();

    for (let index = prefix; index < oldLength - suffix; index++) {
      const normalized = normalizeKey(rows[index]!.key);
      let bucket = oldByKey.get(normalized);

      if (!bucket) {
        bucket = { indices: [], next: 0 };
        oldByKey.set(normalized, bucket);
      }
      bucket.indices.push(index);
    }

    const createdRows: EachRow<T, K>[] = [];

    try {
      for (let index = prefix; index < newLength - suffix; index++) {
        const key = keyBuffer[index]!;
        const bucket = oldByKey.get(normalizeKey(key));
        const oldIndex = bucket && bucket.next < bucket.indices.length
          ? bucket.indices[bucket.next++]
          : undefined;

        if (oldIndex !== undefined) {
          const row = rows[oldIndex]!;
          row.retained = true;
          nextRows[index] = row;
        } else {
          const created = create(nextItems[index]!, index, key);
          createdRows.push(created);
          nextRows[index] = created;
        }
      }
    } catch (cause) {
      for (let index = createdRows.length - 1; index >= 0; index--) {
        const created = createdRows[index]!;
        if (!created.owner.disposed) disposeOwner(created.owner);
      }
      for (const row of rows) row.retained = false;
      throw cause;
    }

    for (let index = 0; index < newLength; index++) {
      updateRow(nextRows[index]!, nextItems[index]!, index, keyBuffer[index]!);
    }

    moveRows(nextRows, currentParent, range.end);

    for (let index = 0; index < oldLength; index++) {
      const previous = rows[index]!;
      if (!previous.retained && !previous.owner.disposed) {
        disposeOwner(previous.owner);
      }
      previous.retained = false;
    }

    rows = nextRows;
  };

  runWithOwner(owner, () => {
    $renderEffectInternal(() => {
      const hydration = !initialized && getHydrationCursor() !== null;
      if (!initialized && !hydration) clearDOMRangeContents(range);
      initialized = true;

      const liveParent = range.start.parentNode;
      if (liveParent) currentParent = liveParent;
      const nextItems = items();
      const newLength = nextItems.length;

      if (keyOf) {
        keyBuffer.length = newLength;
        for (let index = 0; index < newLength; index++) {
          keyBuffer[index] = keyOf(nextItems[index]!, index);
        }
      }

      // Key selectors run tracked above; structural work and row Source writes
      // must not become dependencies of the parent list computation.
      if (hydration) {
        const cursor = createHydrationCursorForRange(range.start, range.end);
        withHydrationCursor(cursor, () => {
          untrack(() => {
            if (keyOf) reconcileKeyed(nextItems);
            else reconcilePositional(nextItems);
          });
        });
        clearHydrationRemainder(cursor);
      } else {
        untrack(() => {
          if (keyOf) reconcileKeyed(nextItems);
          else reconcilePositional(nextItems);
        });
      }
    });
  });

  return {
    range,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (!owner.disposed) disposeOwner(owner);
    }
  };
}
