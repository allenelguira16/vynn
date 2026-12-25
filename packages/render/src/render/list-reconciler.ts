export type ListReconciliation<Entry> = {
  nextEntries: (Entry | undefined)[];
  removedEntries: Entry[];
};

const negativeZeroKey = Symbol("vynn.list.negative-zero");

/** Keeps JavaScript's Object.is key semantics when keys enter a Map. */
export function normalizeListKey(key: string | number): unknown {
  return typeof key === "number" && Object.is(key, -0) ? negativeZeroKey : key;
}

function sameListKey(left: string | number, right: string | number): boolean {
  return Object.is(normalizeListKey(left), normalizeListKey(right));
}

/**
 * Plans row reuse without creating, updating, or disposing any Owners.
 *
 * With no key array, positions are identities. With keys, the common prefix
 * and suffix are retained first, then the unmatched middle is paired in FIFO
 * order. Duplicate keys are deterministic, while callers remain responsible
 * for warning that duplicates make identity ambiguous.
 */
export function reconcileListEntries<Entry>(
  previousEntries: readonly Entry[],
  previousKeys: readonly (string | number)[],
  nextKeys: readonly (string | number)[] | undefined,
  nextLength: number,
): ListReconciliation<Entry> {
  const oldLength = previousEntries.length;
  const nextEntries = new Array<Entry | undefined>(nextLength);
  const removedEntries: Entry[] = [];

  if (!nextKeys) {
    const sharedLength = Math.min(oldLength, nextLength);
    for (let index = 0; index < sharedLength; index++) {
      nextEntries[index] = previousEntries[index]!;
    }
    for (let index = nextLength; index < oldLength; index++) {
      removedEntries.push(previousEntries[index]!);
    }
    return { nextEntries, removedEntries };
  }

  let start = 0;
  let oldEnd = oldLength - 1;
  let newEnd = nextLength - 1;

  while (
    start <= oldEnd &&
    start <= newEnd &&
    sameListKey(previousKeys[start]!, nextKeys[start]!)
  ) {
    nextEntries[start] = previousEntries[start]!;
    start++;
  }

  while (
    oldEnd >= start &&
    newEnd >= start &&
    sameListKey(previousKeys[oldEnd]!, nextKeys[newEnd]!)
  ) {
    nextEntries[newEnd] = previousEntries[oldEnd]!;
    oldEnd--;
    newEnd--;
  }

  if (start <= oldEnd && start <= newEnd) {
    // Reverse chains pair repeated identities in their original FIFO order.
    const nextIndexByKey = new Map<unknown, number>();
    const nextIndexChain = new Array<number>(newEnd - start + 1);

    for (let index = newEnd; index >= start; index--) {
      const identity = normalizeListKey(nextKeys[index]!);
      const previous = nextIndexByKey.get(identity);
      nextIndexChain[index - start] = previous === undefined ? -1 : previous;
      nextIndexByKey.set(identity, index);
    }

    for (let index = start; index <= oldEnd; index++) {
      const entry = previousEntries[index]!;
      const identity = normalizeListKey(previousKeys[index]!);
      const nextIndex = nextIndexByKey.get(identity);

      if (nextIndex !== undefined && nextIndex !== -1) {
        nextEntries[nextIndex] = entry;
        nextIndexByKey.set(identity, nextIndexChain[nextIndex - start]!);
      } else {
        removedEntries.push(entry);
      }
    }
  } else {
    for (let index = start; index <= oldEnd; index++) {
      removedEntries.push(previousEntries[index]!);
    }
  }

  return { nextEntries, removedEntries };
}
