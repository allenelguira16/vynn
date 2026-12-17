import {
  createOwner,
  createStateValue,
  disposeOwner,
  getOwner,
  runWithOwner,
  $renderEffect,
  type Owner,
  type State,
} from "@vynn/reactivity";
import { getOwnerCleanups, PendingReadError } from "@vynn/reactivity/internal";
import {
  getRenderHost,
  type RenderNode,
  type Renderable,
} from "./host";
import {
  registerRenderNodeOwner,
  registerRenderRange,
  removeRenderRange,
  removeRenderedNode,
} from "./range";
import type { ExistingRenderRange } from "./$nodes";
import { $nodes } from "./$nodes";

export type ForKey<T> = (item: T, index: number) => unknown;

type RowRecord<T> = {
  key: unknown;
  rawItem: T;
  owner: Owner;
  itemState?: State<T>;
  indexState?: State<number>;
  nodes: RenderNode[];
  stable: boolean;
};

const negativeZeroIdentity = Symbol("vynn.for.negative-zero");
function normalizeKey(key: unknown): unknown {
  return typeof key === "number" && Object.is(key, -0) ? negativeZeroIdentity : key;
}

function liveRowNodes<T>(row: RowRecord<T>, parent: RenderNode): RenderNode[] {
  const host = getRenderHost();
  const first = row.nodes[0];
  const last = row.nodes[row.nodes.length - 1];
  if (!first || !last) return row.nodes;
  if (host.nodes.parent(first) !== parent || host.nodes.parent(last) !== parent) {
    return row.nodes;
  }

  const result: RenderNode[] = [];
  let current: RenderNode | null = first;
  while (current) {
    result.push(current);
    if (current === last) break;
    current = host.nodes.nextSibling(current);
  }
  return result;
}

function reconcile(
  start: RenderNode,
  end: RenderNode,
  owner: Owner,
  previous: readonly RenderNode[],
  next: readonly RenderNode[],
): void {
  const host = getRenderHost();
  const parent = host.nodes.parent(start);
  if (!parent || host.nodes.parent(end) !== parent) return;

  const nextSet = new Set(next);
  for (const node of previous) {
    if (host.nodes.parent(node) === parent && !nextSet.has(node)) {
      removeRenderedNode(parent, node, owner);
    }
  }

  let cursor: RenderNode | null = end;
  for (let index = next.length - 1; index >= 0; index--) {
    const node = next[index]!;
    if (
      host.nodes.parent(node) === parent &&
      host.nodes.nextSibling(node) === cursor
    ) {
      cursor = node;
      continue;
    }
    host.nodes.insertBefore(parent, node, cursor);
    cursor = node;
  }
}

function renderRows<T>(
  items: readonly T[],
  each: (item: never, index: never) => Renderable,
  keyed: boolean,
  trackIndex: boolean,
  trackItem: boolean,
  parentOwner: Owner | null,
): RenderNode[] {
  const host = getRenderHost();

  return items.map((item, index) => {
    const rowOwner = createOwner(parentOwner);
    const itemValue = trackItem
      ? runWithOwner(rowOwner, () => createStateValue(item))
      : item;
    const indexValue = keyed && trackIndex
      ? runWithOwner(rowOwner, () => createStateValue(index))
      : index;
    const content = runWithOwner(rowOwner, () =>
      each(itemValue as never, indexValue as never),
    );
    const nodes = runWithOwner(rowOwner, () => host.resolveChildren(() => content));
    // Server row Owners remain attached to the request Owner so asynchronous
    // resources and deferred output can finish under the same scope.
    return nodes.length ? nodes : [];
  }).flat();
}

/** Positional rows receive a reactive item and a numeric index. */
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: State<T>, index: number) => Renderable,
  getKey?: undefined,
  stableRow?: boolean,
  trackIndex?: boolean,
  trackItem?: true,
  trackRawItem?: boolean,
): RenderNode[];
/** Keyed rows receive reactive item/index cells when the compiler needs them. */
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: State<T>, index: State<number>) => Renderable,
  getKey: ForKey<T>,
  stableRow?: boolean,
  trackIndex?: true,
  trackItem?: true,
  trackRawItem?: boolean,
): RenderNode[];
/** Keyed callbacks with a static positional index. */
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: State<T>, index: number) => Renderable,
  getKey: ForKey<T>,
  stableRow: boolean,
  trackIndex: false,
  trackItem?: true,
  trackRawItem?: boolean,
): RenderNode[];
/** Callbacks that do not read the item receive the plain item value. */
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: T, index: number) => Renderable,
  getKey: ForKey<T> | undefined,
  stableRow: boolean,
  trackIndex: false,
  trackItem: false,
  trackRawItem?: boolean,
): RenderNode[];
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: T, index: State<number>) => Renderable,
  getKey: ForKey<T> | undefined,
  stableRow: boolean,
  trackIndex: true,
  trackItem: false,
  trackRawItem?: boolean,
): RenderNode[];
export function $for<T>(
  items: () => readonly T[] | null | undefined,
  each: (item: never, index: never) => Renderable,
  getKey?: ForKey<T>,
  stableRow = false,
  trackIndex = true,
  trackItem = true,
  trackRawItem = true,
  existingRange?: ExistingRenderRange,
): RenderNode[] {
  const host = getRenderHost();
  const parentOwner = getOwner();
  const keyed = getKey !== undefined;

  if (host.platform === "server") {
    const rows = (items() ?? []) as readonly T[];
    // Match the legacy hydration contract: server rows are ordinary children
    // of the dynamic slot. Client row templates claim them in render order.
    return renderRows(rows, each, keyed, trackIndex, trackItem, parentOwner);
  }

  if (!parentOwner) {
    throw new Error("[vynn/render]: $for() must run inside a render Owner.");
  }

  const createClientRange = (hydratedRange?: ExistingRenderRange): RenderNode[] => {
  const existingRange = hydratedRange;
  const owner = existingRange?.owner ?? createOwner(parentOwner);
  const start = existingRange?.start ?? host.nodes.createComment("vynn:for:start");
  const end = existingRange?.end ?? host.nodes.createComment("vynn:for:end");
  let rows: RowRecord<T>[] = [];
  let currentNodes = existingRange?.nodes.slice() ?? [];
  let disposed = false;
  // A list source can settle after its containing JSX slot has finished the
  // synchronous hydration pass. Retain that slot cursor until the first list
  // reconciliation succeeds.
  let hydrationScope = host.hydration?.captureScope();

  registerRenderRange(start, end, owner);

  const createRow = (item: T, index: number, key: unknown): RowRecord<T> => {
    const rowOwner = createOwner(owner);
    const itemState = trackItem
      ? runWithOwner(rowOwner, () => createStateValue(item))
      : undefined;
    const indexState = keyed && trackIndex
      ? runWithOwner(rowOwner, () => createStateValue(index))
      : undefined;
    const itemArgument = itemState ?? item;
    const indexArgument = indexState ?? index;
    let nodes: RenderNode[];

    if (stableRow) {
      const rendered = runWithOwner(rowOwner, () =>
        each(itemArgument as never, indexArgument as never),
      );
      nodes = runWithOwner(rowOwner, () => host.resolveChildren(() => rendered));
      if (nodes.length > 0) {
        registerRenderNodeOwner(nodes[0]!, rowOwner);
        getOwnerCleanups(rowOwner).push(() => {
          for (const node of nodes) {
            const parent = host.nodes.parent(node);
            if (parent) host.nodes.remove(node);
          }
        });
      }
    } else {
      const rendered = runWithOwner(rowOwner, () =>
        each(itemArgument as never, indexArgument as never),
      );
      nodes = runWithOwner(rowOwner, () => $nodes(() => rendered, undefined, rowOwner));
    }

    return {
      key,
      rawItem: item,
      owner: rowOwner,
      itemState,
      indexState,
      nodes,
      stable: stableRow,
    };
  };

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    host.hydration?.releaseScope(hydrationScope);
    hydrationScope = undefined;
    for (const row of rows) {
      if (!row.owner.disposed && !row.owner.disposing) disposeOwner(row.owner);
    }
    rows = [];
    removeRenderRange(start, end);
  };

  runWithOwner(owner, () => {
    getOwnerCleanups(owner).push(cleanup);

    const renderAttempt = (): void => {
      const rollbackHydration = host.hydration?.beginAttempt();
      try {
        let source: readonly T[];
        try {
          source = items() ?? [];
        } catch (cause) {
          // Async collections subscribe this computation before throwing.
          // Keep the captured slot scope so this same list can claim its SSR
          // rows when the resource resolves.
          if (cause instanceof PendingReadError) {
            rollbackHydration?.();
            return;
          }
          throw cause;
        }

        const nextRows: RowRecord<T>[] = [];
        const buckets = new Map<unknown, RowRecord<T>[]>();
        const seen = new Set<unknown>();

        for (const row of rows) {
          const key = normalizeKey(row.key);
          const bucket = buckets.get(key);
          if (bucket) bucket.push(row);
          else buckets.set(key, [row]);
        }

        for (let index = 0; index < source.length; index++) {
          const item = source[index]!;
          const key = keyed ? getKey!(item, index) : index;
          const normalizedKey = normalizeKey(key);
          if (seen.has(normalizedKey)) {
            console.warn(
              "[vynn] Duplicate key detected in a $for list. Keys should be unique among sibling rows.",
            );
          }
          seen.add(normalizedKey);

          const bucket = buckets.get(normalizedKey);
          let row = bucket?.shift();

          if (
            row &&
            !trackItem &&
            trackRawItem &&
            !Object.is(row.rawItem, item)
          ) {
            disposeOwner(row.owner);
            row = undefined;
          }

          if (!row) {
            row = createRow(item, index, key);
          } else {
            if (row.itemState && !Object.is(row.itemState.value, item)) {
              row.itemState.value = item;
            }
            if (row.indexState && row.indexState.value !== index) {
              row.indexState.value = index;
            }
            row.rawItem = trackRawItem ? item : row.rawItem;
          }

          nextRows.push(row);
        }

        for (const bucket of buckets.values()) {
          for (const row of bucket) disposeOwner(row.owner);
        }

        const parent = host.nodes.parent(start);
        const nextNodes = parent
          ? nextRows.flatMap(row => liveRowNodes(row, parent))
          : nextRows.flatMap(row => row.nodes);

        reconcile(start, end, owner, currentNodes, nextNodes);
        rows = nextRows;
        currentNodes = nextNodes;

        // Claim scope is only needed for the first successful list render.
        // Subsequent filtering/sorting updates are normal client reconciliations.
        host.hydration?.releaseScope(hydrationScope);
        hydrationScope = undefined;
      } catch (cause) {
        rollbackHydration?.();
        host.hydration?.releaseScope(hydrationScope);
        hydrationScope = undefined;
        throw cause;
      }
    };

    $renderEffect(() => {
      if (hydrationScope && host.hydration) {
        host.hydration.withScope(hydrationScope, renderAttempt);
      } else {
        renderAttempt();
      }
    });
  });

  return [start, ...currentNodes, end];
  };

  // Do not require a server-side list marker. The enclosing compiler slot
  // already bounds this list, and row templates claim existing SSR nodes from
  // its cursor in the same order the legacy renderer used.
  return createClientRange(existingRange);
}

/**
 * Creates a live props view over a reactive row item. Property reads always
 * resolve against the latest item value without allocating a new props object.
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
