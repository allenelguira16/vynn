import type { JSX } from "../types/jsx";

import {
  $renderEffectInternal,
  batch,
  createOwner,
  createStateValue,
  disposeOwner,
  disposeOwners,
  getOwner,
  markRef,
  notify,
  runWithOwner,
  setOwnerDisposeCallback,
  track,
  untrack,
  type Owner,
  type Source,
  type State,
} from "@vynn/reactivity";
import { hasRegisteredOwnerNode, registerOwnerNode } from "./$cmpnt.util";
import { $nodes } from "./$nodes";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";

const FOR_ITEM_STATE = Symbol("vynn.for.item-state");
const FOR_ITEM_VALUE = Symbol("vynn.for.item-value");
const FOR_INDEX_STATE = Symbol("vynn.for.index-state");
const FOR_RENDERED = Symbol("vynn.for.rendered");

type ListKey = string | number;

type ForRow<T> = Owner & Source & {
  [FOR_ITEM_STATE]?: State<T>;
  [FOR_ITEM_VALUE]?: T;
  [FOR_INDEX_STATE]?: State<number>;
  [FOR_RENDERED]?: JSX.Element;
};

type ForItemOwner<T> = ForRow<T> & {
  value: T;
  [FOR_ITEM_VALUE]: T;
};

export function $forItemProps<T>(item: State<T>): T {
  const target = Object.create(null) as object;

  return new Proxy(target, {
    get(_target, property) {
      const current = item.value;
      return current == null ? undefined : Reflect.get(Object(current), property, current);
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

function getForRowValue<T>(this: ForItemOwner<T>): T {
  track(this);
  return this[FOR_ITEM_VALUE];
}

function setForRowValue<T>(this: ForItemOwner<T>, next: T): void {
  if (Object.is(this[FOR_ITEM_VALUE], next)) return;
  this[FOR_ITEM_VALUE] = next;
  notify(this);
}

function createForItemState<T>(owner: ForRow<T>, value: T): State<T> {
  const source = owner as ForItemOwner<T>;
  source[FOR_ITEM_VALUE] = value;
  Object.defineProperty(source, "value", {
    configurable: true,
    enumerable: true,
    get: getForRowValue,
    set: setForRowValue,
  });
  return markRef<ForItemOwner<T>, T>(source, true) as State<T>;
}

function releaseForRow(owner: Owner): void {
  const row = owner as ForRow<unknown>;
  const itemState = row[FOR_ITEM_STATE];
  delete row[FOR_ITEM_STATE];
  delete row[FOR_INDEX_STATE];
  delete row[FOR_RENDERED];
  if (itemState !== (owner as unknown as State<unknown>)) delete row[FOR_ITEM_VALUE];
}

const negativeZeroKey = Symbol("vynn.for.negative-zero");

function normalizeKey(key: ListKey): unknown {
  return typeof key === "number" && Object.is(key, -0) ? negativeZeroKey : key;
}

function sameKey(left: ListKey, right: ListKey): boolean {
  return Object.is(normalizeKey(left), normalizeKey(right));
}

function registerRenderedNodes(value: JSX.Element, owner: Owner): void {
  if (Array.isArray(value)) {
    for (const child of value) registerRenderedNodes(child as JSX.Element, owner);
    return;
  }
  if (value && typeof value === "object" && "nodeType" in value) {
    const node = value as Node;
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }
}

function sameNodes(left: JSX.Element[], right: JSX.Element[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!Object.is(left[index], right[index])) return false;
  }
  return true;
}

/**
 * Reconciles JSX rows. Rows use positional identity by default; an optional
 * compiler-extracted key selector enables stable keyed identity.
 */
export function $for<T>(
  items: () => readonly T[] | null | undefined | false,
  each: (item: State<T>, index: State<number>) => JSX.Element,
  key?: (item: T, index: number) => ListKey,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const listOwner = createOwner(getOwner(), { identity: false });
  const tracksIndex = each.length > 1;

  const renderItem = (item: State<T>, index: State<number> | undefined): JSX.Element =>
    withDOMNamespace(namespace, () => untrack(() => each(item, index as State<number>)));

  const createRow = (value: T, index: number): ForRow<T> => {
    const owner = createOwner(listOwner, { identity: false });
    const row = owner as ForRow<T>;
    setOwnerDisposeCallback(owner, releaseForRow, false);

    try {
      return runWithOwner(owner, () => {
        const itemState = createForItemState(row, value);
        const indexState = tracksIndex ? createStateValue(index) : undefined;
        row[FOR_ITEM_STATE] = itemState;
        row[FOR_INDEX_STATE] = indexState;
        const rendered = renderItem(itemState, indexState);
        row[FOR_RENDERED] = rendered;
        registerRenderedNodes(rendered, owner);
        return row;
      });
    } catch (cause) {
      try {
        disposeOwner(owner);
      } catch (cleanupCause) {
        throw new AggregateError([cause, cleanupCause], "[Vynn] A list row failed to render and its cleanup also failed.");
      }
      throw cause;
    }
  };

  const updateRow = (row: ForRow<T>, value: T, index: number): void => {
    const itemState = row[FOR_ITEM_STATE];
    // Avoid subscribing the list effect to row sources during reconciliation.
    if (itemState && !Object.is(row[FOR_ITEM_VALUE], value)) itemState.value = value;
    const indexState = row[FOR_INDEX_STATE];
    if (indexState && indexState.value !== index) indexState.value = index;
  };

  const snapshotItems = (): T[] => {
    const source = items() || [];
    const length = source.length;
    const snapshot = new Array<T>(length);
    for (let index = 0; index < length; index++) snapshot[index] = source[index]!;
    return snapshot;
  };

  const collectKeys = (values: T[]): ListKey[] | undefined => {
    if (!key) return undefined;
    const keys = new Array<ListKey>(values.length);
    for (let index = 0; index < values.length; index++) keys[index] = key(values[index]!, index);

    if (import.meta.env.DEV) {
      const seen = new Set<unknown>();
      for (const identity of keys) {
        const normalized = normalizeKey(identity);
        if (seen.has(normalized)) {
          console.warn("[vynn] Duplicate key detected in a $for list. Keys should be unique among sibling rows.");
        } else {
          seen.add(normalized);
        }
      }
    }
    return keys;
  };

  let oldEntries: ForRow<T>[] = [];
  let oldKeys: ListKey[] = [];
  let renderedNodes: JSX.Element[] = [];

  if (import.meta.env.SSR) {
    try {
      const values = snapshotItems();
      const keys = collectKeys(values);
      untrack(() => {
        const rows: ForRow<T>[] = [];
        try {
          for (let index = 0; index < values.length; index++) rows.push(createRow(values[index]!, index));
        } catch (cause) {
          const cleanupErrors: unknown[] = [];
          for (let index = rows.length - 1; index >= 0; index--) {
            try { disposeOwner(rows[index]!); } catch (cleanupCause) { cleanupErrors.push(cleanupCause); }
          }
          if (cleanupErrors.length) {
            throw new AggregateError([cause, ...cleanupErrors], "[Vynn] A server-rendered list failed and earlier row cleanup also failed.");
          }
          throw cause;
        }
        oldEntries = rows;
        oldKeys = keys ?? [];
        renderedNodes = rows.map((row) => row[FOR_RENDERED]!);
      });
      return runWithOwner(listOwner, () => $nodes(() => renderedNodes, undefined, listOwner));
    } catch (cause) {
      try {
        disposeOwner(listOwner);
      } catch (cleanupCause) {
        throw new AggregateError([cause, cleanupCause], "[Vynn] A server-rendered list failed and its cleanup also failed.");
      }
      throw cause;
    }
  }

  const output = createStateValue<JSX.Element[]>([]);

  const reconcile = (): void => {
    // Track the list source and custom-key reads only. Like Solid's mapArray,
    // the actual diff, mapper execution, and row updates are untracked.
    const nextItems = snapshotItems();
    const nextKeys = collectKeys(nextItems);

    untrack(() => {
      const oldLength = oldEntries.length;
      const newLength = nextItems.length;
      const nextEntries = new Array<ForRow<T>>(newLength);
      const removedEntries: ForRow<T>[] = [];

      if (!nextKeys) {
        // Default positional identity: rows stay at their array positions.
        const sharedLength = Math.min(oldLength, newLength);
        for (let index = 0; index < sharedLength; index++) nextEntries[index] = oldEntries[index]!;
        for (let index = newLength; index < oldLength; index++) removedEntries.push(oldEntries[index]!);
      } else {
        let start = 0;
        let oldEnd = oldLength - 1;
        let newEnd = newLength - 1;

        // Reuse the common prefix.
        while (start <= oldEnd && start <= newEnd && sameKey(oldKeys[start]!, nextKeys[start]!)) {
          nextEntries[start] = oldEntries[start]!;
          start++;
        }

        // Reuse the common suffix.
        while (oldEnd >= start && newEnd >= start && sameKey(oldKeys[oldEnd]!, nextKeys[newEnd]!)) {
          nextEntries[newEnd] = oldEntries[oldEnd]!;
          oldEnd--;
          newEnd--;
        }

        if (start <= oldEnd && start <= newEnd) {
          // Reverse chains give duplicate keys deterministic FIFO matches.
          const nextIndexByKey = new Map<unknown, number>();
          const nextIndexChain = new Array<number>(newEnd - start + 1);

          for (let index = newEnd; index >= start; index--) {
            const identity = normalizeKey(nextKeys[index]!);
            const previous = nextIndexByKey.get(identity);
            nextIndexChain[index - start] = previous === undefined ? -1 : previous;
            nextIndexByKey.set(identity, index);
          }

          for (let index = start; index <= oldEnd; index++) {
            const row = oldEntries[index]!;
            const identity = normalizeKey(oldKeys[index]!);
            const nextIndex = nextIndexByKey.get(identity);
            if (nextIndex !== undefined && nextIndex !== -1) {
              nextEntries[nextIndex] = row;
              nextIndexByKey.set(identity, nextIndexChain[nextIndex - start]!);
            } else {
              removedEntries.push(row);
            }
          }
        } else {
          for (let index = start; index <= oldEnd; index++) removedEntries.push(oldEntries[index]!);
        }
      }

      // Create new rows before touching retained rows so a throwing mapper
      // leaves the previous committed list intact.
      const createdEntries: ForRow<T>[] = [];
      try {
        for (let index = 0; index < newLength; index++) {
          if (nextEntries[index]) continue;
          const row = createRow(nextItems[index]!, index);
          nextEntries[index] = row;
          createdEntries.push(row);
        }
      } catch (cause) {
        const cleanupErrors: unknown[] = [];
        for (let index = createdEntries.length - 1; index >= 0; index--) {
          try { disposeOwner(createdEntries[index]!); } catch (cleanupCause) { cleanupErrors.push(cleanupCause); }
        }
        if (cleanupErrors.length) {
          throw new AggregateError([cause, ...cleanupErrors], "[Vynn] A list update failed and newly-created row cleanup also failed.");
        }
        throw cause;
      }

      const nextNodes = new Array<JSX.Element>(newLength);
      batch(() => {
        for (let index = 0; index < newLength; index++) {
          const row = nextEntries[index]!;
          updateRow(row, nextItems[index]!, index);
          nextNodes[index] = row[FOR_RENDERED]!;
        }
        oldEntries = nextEntries;
        oldKeys = nextKeys ?? [];

        if (!sameNodes(renderedNodes, nextNodes)) {
          renderedNodes = nextNodes;
          output.value = nextNodes;
        }
      });
      disposeOwners(removedEntries, "[Vynn] Multiple removed list row cleanups failed.");
    });
  };

  try {
    runWithOwner(listOwner, () => $renderEffectInternal(reconcile));
    return $nodes(() => output.value, undefined, listOwner);
  } catch (cause) {
    try {
      disposeOwner(listOwner);
    } catch (cleanupCause) {
      throw new AggregateError([cause, cleanupCause], "[Vynn] A list failed to initialize and its cleanup also failed.");
    }
    throw cause;
  }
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
