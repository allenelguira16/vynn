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
  track,
  untrack,
  type Owner,
  type Source,
  type State,
} from "@vynn/reactivity";
import { hasRegisteredOwnerNode, isComponentWrapper, registerOwnerNode, unregisterOwnerNodes } from "./$cmpnt.util";
import { $region } from "./$region";
import { isRenderNode } from "../dom/node-operations";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { normalizeListKey, reconcileListEntries } from "./list-reconciler";

const FOR_ITEM_VALUE = Symbol("vynn.for.item-value");
const FOR_INDEX_STATE = Symbol("vynn.for.index-state");
const FOR_RENDERED = Symbol("vynn.for.rendered");

type ListKey = string | number;

type ForRow<T> = Owner & Source & {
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

function releaseForRow(): void {
  // Owner cleanups execute inside their owning scope, so this shared callback
  // can find the row without allocating one closure per item.
  const owner = getOwner();
  if (!owner) return;
  const row = owner as ForRow<unknown>;
  // The row's shared dispose callback releases node associations, so its
  // rendered root does not need a separate owner-cleanup closure.
  unregisterOwnerNodes(row);
  delete row[FOR_INDEX_STATE];
  delete row[FOR_RENDERED];
}

function registerRenderedNodes(value: JSX.Element, owner: Owner): void {
  if (Array.isArray(value)) {
    for (const child of value) registerRenderedNodes(child as JSX.Element, owner);
    return;
  }
  if (isRenderNode(value)) {
    const node = value as Node;
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner, false);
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
  const componentEach = isComponentWrapper(each);
  const tracksIndex = each.length > 1;

  const renderItem = (item: State<T>, index: State<number> | undefined): JSX.Element =>
    withDOMNamespace(namespace, () =>
      untrack(() =>
        componentEach
          ? (each as unknown as (props: T) => JSX.Element)($forItemProps(item))
          : each(item, index as State<number>),
      ),
    );

  const createRow = (value: T, index: number): ForRow<T> => {
    const owner = createOwner(listOwner, { identity: false });
    const row = owner as ForRow<T>;
    owner.disposeCallback = releaseForRow;

    try {
      return runWithOwner(owner, () => {
        const itemState = createForItemState(row, value);
        const indexState = tracksIndex ? createStateValue(index) : undefined;
        if (indexState) row[FOR_INDEX_STATE] = indexState;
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
    // The row Owner is also its item State. Avoid a self-reference field and
    // avoid subscribing the list effect to row sources during reconciliation.
    if (!Object.is(row[FOR_ITEM_VALUE], value)) {
      (row as ForItemOwner<T>).value = value;
    }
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
        const normalized = normalizeListKey(identity);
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
      return runWithOwner(listOwner, () => $region(() => renderedNodes, undefined, listOwner));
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
      const newLength = nextItems.length;
      const { nextEntries, removedEntries } = reconcileListEntries(
        oldEntries,
        oldKeys,
        nextKeys,
        newLength,
      );

      // Create new rows before touching retained rows so a throwing mapper
      // leaves the previous committed list intact.
      const createdEntries: ForRow<T>[] = [];
      try {
        for (let index = 0; index < newLength; index++) {
          if (nextEntries[index] !== undefined) continue;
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

      const nextRows = new Array<ForRow<T>>(newLength);
      for (let index = 0; index < newLength; index++) {
        const row = nextEntries[index];
        if (!row) {
          throw new Error("[Vynn] List reconciliation did not produce a row for index " + index + ".");
        }
        nextRows[index] = row;
      }

      const nextNodes = new Array<JSX.Element>(newLength);
      batch(() => {
        for (let index = 0; index < newLength; index++) {
          const row = nextRows[index]!;
          updateRow(row, nextItems[index]!, index);
          nextNodes[index] = row[FOR_RENDERED]!;
        }
        oldEntries = nextRows;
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
    return $region(() => output.value, undefined, listOwner);
  } catch (cause) {
    try {
      disposeOwner(listOwner);
    } catch (cleanupCause) {
      throw new AggregateError([cause, cleanupCause], "[Vynn] A list failed to initialize and its cleanup also failed.");
    }
    throw cause;
  }
}
