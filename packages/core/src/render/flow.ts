import type { JSX } from "../types/jsx";
import {
  createOwner,
  disposeOwner,
  getOwner,
  registerOwnerCleanup,
  runWithOwner,
  type Owner
} from "../life-cycle/owner";
import { batch, untrack } from "../reactivity/effect";
import { $renderEffect } from "../reactivity/effect";
import { createStateValue, type State } from "../reactivity/state";
import { createRowItem, type RowItem } from "../reactivity/row-item";
import { $nodes } from "./nodes";
import { beginDOMCommit, endDOMCommit } from "./commit";
import { hasNodeOwner, registerNodeOwner } from "./component";

export type IfOptions = {
  keepAlive?: boolean;
};

type IfBranch = {
  owner: Owner;
  nodes: Node[];
  fragment: DocumentFragment;
  shortCircuit?: State<unknown>;
};

export function $if(
  condition: () => unknown,
  consequent: () => JSX.Element,
  alternate?: () => JSX.Element,
  options: IfOptions = {}
): JSX.Element {
  if (import.meta.env.SSR) {
    const value = condition();
    if (value) return consequent();
    if (alternate) return alternate();
    return (typeof value === "boolean" ? null : value) as JSX.Element;
  }

  const owner = createOwner(getOwner());
  const marker = document.createTextNode("");
  registerNodeOwner(marker, owner);

  const keepAlive = options.keepAlive ?? false;
  const branches = keepAlive ? new Map<boolean, IfBranch>() : undefined;
  let activeKey = false;
  let activeBranch: IfBranch;

  const createBranch = (key: boolean, value: unknown, parked: boolean): IfBranch => {
    const branchOwner = createOwner(owner);

    try {
      const shortCircuit = !key && !alternate
        ? createStateValue(value)
        : undefined;

      const range = runWithOwner(branchOwner, () => $nodes(
        () => {
          if (key) return consequent();
          if (alternate) return alternate();

          const result = shortCircuit!.value;
          return (typeof result === "boolean" ? undefined : result) as JSX.Element;
        },
        undefined,
        branchOwner
      )) as unknown as Node[];

      const branch: IfBranch = {
        owner: branchOwner,
        nodes: range,
        fragment: document.createDocumentFragment(),
        shortCircuit
      };

      if (parked) branch.fragment.append(...range);
      branches?.set(key, branch);
      return branch;
    } catch (error) {
      disposeOwner(branchOwner);
      throw error;
    }
  };

  const initialValue = untrack(condition);
  activeKey = !!initialValue;
  activeBranch = createBranch(activeKey, initialValue, false);

  const park = (branch: IfBranch): void => {
    const start = branch.nodes[0];
    const end = branch.nodes[branch.nodes.length - 1];
    if (!start || !end) return;

    const parent = start.parentNode;
    if (!parent || end.parentNode !== parent) {
      if (start.parentNode) branch.fragment.appendChild(start);
      if (end.parentNode) branch.fragment.appendChild(end);
      return;
    }

    let node: Node | null = start;
    while (node) {
      const next: Node | null = node.nextSibling;
      branch.fragment.appendChild(node);
      if (node === end) break;
      node = next;
    }
  };

  const activate = (branch: IfBranch): void => {
    if (branch.owner.disposed) return;

    const parent = marker.parentNode;
    if (!parent) {
      queueMicrotask(() => {
        if (activeBranch === branch) activate(branch);
      });
      return;
    }

    if (branch.fragment.childNodes.length === 0) {
      branch.fragment.append(...branch.nodes);
    }

    parent.insertBefore(branch.fragment, marker);
  };

  // The conditional owner owns each branch; its own render effect is disposed
  // after its child branches. Register marker cleanup before the effect.
  registerOwnerCleanup(owner, () => {
    if (marker.parentNode) marker.parentNode.removeChild(marker);
  });

  runWithOwner(owner, () => {
    $renderEffect(() => {
      beginDOMCommit(owner);
      let committed = false;

      try {
        const nextValue = condition();
        const nextKey = !!nextValue;

        if (nextKey === activeKey) {
          if (!nextKey && !alternate && activeBranch.shortCircuit) {
            activeBranch.shortCircuit.value = nextValue;
          }
          committed = true;
          return;
        }

        let nextBranch = branches?.get(nextKey);
        if (!nextBranch) {
          nextBranch = createBranch(nextKey, nextValue, true);
        } else if (!nextKey && !alternate && nextBranch.shortCircuit) {
          nextBranch.shortCircuit.value = nextValue;
        }

        const previousBranch = activeBranch;
        activeBranch = nextBranch;
        activeKey = nextKey;

        if (keepAlive) {
          park(previousBranch);
          activate(nextBranch);
        } else {
          disposeOwner(previousBranch.owner);
          activate(nextBranch);
        }

        committed = true;
      } finally {
        endDOMCommit(committed);
      }
    });
  });

  return [...activeBranch.nodes, marker] as unknown as JSX.Element;
}

type ForRow<T> = {
  identity: unknown;
  owner: Owner;
  item?: RowItem<T>;
  value: T;
  index?: State<number>;
  nodes: JSX.Element;
};

const negativeZeroIdentity = Symbol("vynn.core.negative-zero");

function normalizeIdentity(identity: unknown): unknown {
  return typeof identity === "number" && Object.is(identity, -0)
    ? negativeZeroIdentity
    : identity;
}

function registerRenderedNodes(value: JSX.Element, owner: Owner): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      registerRenderedNodes(child as JSX.Element, owner);
    }
    return;
  }

  if (
    value &&
    typeof value === "object" &&
    "nodeType" in value &&
    !hasNodeOwner(value as Node)
  ) {
    registerNodeOwner(value as Node, owner);
  }
}

export function $for<T>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey: undefined,
  warnMissingKey: true
): JSX.Element;

export function $for<T>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey: (item: T, index: number) => K
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey: ((item: T, index: number) => K) | undefined,
  warnMissingKey: true
): JSX.Element;

export function $for<T, K>(
  items: () => T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey: ((item: T, index: number) => K) | undefined,
  warnMissingKey: boolean,
  stableRow?: boolean,
  trackIndex?: boolean
): JSX.Element;

export function $for<T, K>(
  items: () => readonly T[],
  each: (item: T, index: State<number>) => JSX.Element,
  getKey?: ((item: T, index: number) => K) | undefined,
  warnMissingKey = false,
  stableRow = false,
  trackIndex = true
): JSX.Element {
  if (import.meta.env.SSR) {
    const values = items() ?? [];
    const keyed = typeof getKey === "function";
    const renderItem = each;

    if (!keyed && warnMissingKey && values.length > 0 && import.meta.env.DEV) {
      console.warn(
        "[vynn] Each child in a list should have a unique key prop. " +
        "Add a key to the root JSX element returned by map() to preserve row identity."
      );
    }

    return values.map((item, index) => {
      const indexValue = trackIndex
        ? createStateValue(index)
        : undefined as unknown as State<number>;
      return renderItem(item, indexValue);
    }) as unknown as JSX.Element;
  }

  const owner = createOwner(getOwner());
  const keyed = typeof getKey === "function";
  const renderItem = each;

  let rows: ForRow<T>[] = [];
  let outputRows: JSX.Element[] = [];
  let warnedMissingKey = false;
  let warnedDuplicateKey = false;

  const updateRows = (): JSX.Element[] => {
    const values = items() ?? [];

    if (
      !keyed &&
      warnMissingKey &&
      values.length > 0 &&
      !warnedMissingKey &&
      import.meta.env.DEV
    ) {
      warnedMissingKey = true;
      console.warn(
        "[vynn] Each child in a list should have a unique key prop. " +
        "Add a key to the root JSX element returned by map() to preserve row identity."
      );
    }

    // Read key selectors while tracking. The common same-order path compares
    // keys in place and avoids allocating an identities array. Everything
    // below this point is reconciliation work and must not become a dependency.
    let identities: unknown[] | undefined;

    if (keyed && values.length === rows.length) {
      let unchangedOrder = true;
      let hasItemUpdates = false;
      let canUpdateItemsInPlace = true;

      for (let index = 0; index < values.length; index++) {
        const item = values[index]!;
        const row = rows[index]!;
        const identity = getKey!(item, index);

        if (!Object.is(identity, row.identity)) {
          unchangedOrder = false;
          identities = new Array<unknown>(values.length);

          // Keys before the mismatch were just evaluated and matched exactly.
          // Reuse their stored identities so each selector still runs once.
          for (let previous = 0; previous < index; previous++) {
            identities[previous] = rows[previous]!.identity;
          }

          identities[index] = identity;

          for (let next = index + 1; next < values.length; next++) {
            identities[next] = getKey!(values[next]!, next);
          }

          break;
        }

        if (!Object.is(item, row.value)) {
          hasItemUpdates = true;
          // Validate replacement shape during the key scan. The second pass
          // can then update the row source without repeating this prototype check.
          if (!row.item?.canUpdate(item)) canUpdateItemsInPlace = false;
        }
      }

      if (unchangedOrder) {
        // The no-allocation path still performs development duplicate-key
        // diagnostics before returning.
        if (keyed && import.meta.env.DEV && !warnedDuplicateKey) {
          const seen = new Set<unknown>();

          for (const row of rows) {
            const key = normalizeIdentity(row.identity);

            if (seen.has(key)) {
              warnedDuplicateKey = true;
              console.warn(
                "[vynn] Duplicate key detected in a $for list. Keys should be unique among sibling rows."
              );
              break;
            }

            seen.add(key);
          }
        }

        // The key scan above also detects whether any row object changed.
        // Avoid a second O(n) pass for the common case where callers replace
        // the array but preserve every item reference.
        if (!hasItemUpdates) return outputRows;

        if (canUpdateItemsInPlace) {
          // Object rows use one transparent facade instead of a nested State<T>
          // cell. A facade can follow replacement objects while preserving the
          // identity of the row callback parameter.
          untrack(() => {
            batch(() => {
              for (let index = 0; index < values.length; index++) {
                const row = rows[index]!;
                const nextItem = values[index]!;

                if (Object.is(row.value, nextItem)) continue;
                row.item!.updateKnownPlainObject(nextItem);
                row.value = nextItem;
              }
            });
          });

          return outputRows;
        }

        // The key selectors already ran in the same-order check. Reuse the
        // identities when a primitive or non-plain object needs row rebuilding.
        identities = rows.map(row => row.identity);
      }
    }

    identities ??= keyed
      ? values.map((item, index) => getKey!(item, index))
      : values.slice();

    if (keyed && import.meta.env.DEV) {
      const seen = new Set<unknown>();

      for (const identity of identities) {
        const key = normalizeIdentity(identity);

        if (seen.has(key)) {
          if (!warnedDuplicateKey) {
            warnedDuplicateKey = true;
            console.warn(
              "[vynn] Duplicate key detected in a $for list. Keys should be unique among sibling rows."
            );
          }
        } else {
          seen.add(key);
        }
      }
    }

    return untrack(() => {
      const buckets = new Map<unknown, ForRow<T>[]>();

      for (const row of rows) {
        const key = normalizeIdentity(row.identity);
        const bucket = buckets.get(key);
        if (bucket) bucket.push(row);
        else buckets.set(key, [row]);
      }

      const nextRows: ForRow<T>[] = [];
      const output: JSX.Element[] = [];
      const created: ForRow<T>[] = [];

      try {
        batch(() => {
          for (let index = 0; index < values.length; index++) {
            const item = values[index]!;
            const identity = identities[index];
            const key = normalizeIdentity(identity);
            const bucket = buckets.get(key);
            let row = bucket?.shift();

            if (row) {
              const canKeepRow = Object.is(row.value, item) ||
                !!row.item?.update(item);

              if (canKeepRow) {
                row.identity = identity;
                row.value = item;
                if (row.index) row.index.value = index;
              } else {
                disposeOwner(row.owner);
                row = undefined;
              }
            }

            if (!row) {
              const rowOwner = createOwner(owner);

              try {
                const rowItem = keyed ? createRowItem(item) : undefined;
                const itemValue = rowItem?.item ?? item;
                const indexState = trackIndex ? createStateValue(index) : undefined;
                const rowIndex = indexState as State<number>;

                const nodes = runWithOwner(rowOwner, () => {
                  if (stableRow) {
                    const rendered = renderItem(itemValue, rowIndex);
                    registerRenderedNodes(rendered, rowOwner);
                    return rendered;
                  }

                  return $nodes(
                    () => renderItem(itemValue, rowIndex),
                    undefined,
                    rowOwner
                  );
                });

                row = {
                  identity,
                  owner: rowOwner,
                  item: rowItem,
                  value: item,
                  index: indexState,
                  nodes
                };
                created.push(row);
              } catch (error) {
                disposeOwner(rowOwner);
                throw error;
              }
            }

            nextRows.push(row);
            output.push(row.nodes);
          }
        });
      } catch (error) {
        for (const row of created) disposeOwner(row.owner);
        throw error;
      }

      for (const bucket of buckets.values()) {
        for (const stale of bucket) disposeOwner(stale.owner);
      }

      rows = nextRows;
      outputRows = output;
      return outputRows;
    });
  };

  return runWithOwner(owner, () => $nodes(
    () => updateRows(),
    undefined,
    owner,
    true
  ));
}

export function $cache<T>(factory: () => T): () => T {
  let initialized = false;
  let value: T;

  return () => {
    if (!initialized) {
      value = factory();
      initialized = true;
    }

    return value;
  };
}
