import { describe, expect, it } from "vitest";

import {
  normalizeListKey,
  reconcileListEntries,
} from "../../src/render/list-reconciler";

describe("render/list-reconciler.ts", () => {
  it("uses positional identity when no key selector is supplied", () => {
    const first = { id: "a" };
    const second = { id: "b" };
    const third = { id: "c" };

    const result = reconcileListEntries(
      [first, second, third],
      [],
      undefined,
      2,
    );

    expect(result.nextEntries[0]).toBe(first);
    expect(result.nextEntries[1]).toBe(second);
    expect(result.nextEntries).toHaveLength(2);
    expect(result.removedEntries).toEqual([third]);
  });

  it("leaves new positional rows empty for the caller to create", () => {
    const first = { id: "a" };
    const second = { id: "b" };

    const result = reconcileListEntries(
      [first, second],
      [],
      undefined,
      3,
    );

    expect(result.nextEntries[0]).toBe(first);
    expect(result.nextEntries[1]).toBe(second);
    expect(result.nextEntries[2]).toBeUndefined();
    expect(result.removedEntries).toEqual([]);
  });

  it("reuses keyed entries across a reorder and removes only absent keys", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };

    const result = reconcileListEntries(
      [a, b, c],
      ["a", "b", "c"],
      ["c", "a", "d"],
      3,
    );

    expect(result.nextEntries[0]).toBe(c);
    expect(result.nextEntries[1]).toBe(a);
    expect(result.nextEntries[2]).toBeUndefined();
    expect(result.removedEntries).toEqual([b]);
  });

  it("reuses a common prefix and suffix around a changed middle", () => {
    const first = { id: "first" };
    const middle = { id: "middle" };
    const last = { id: "last" };

    const result = reconcileListEntries(
      [first, middle, last],
      ["first", "middle", "last"],
      ["first", "new-middle", "last"],
      3,
    );

    expect(result.nextEntries[0]).toBe(first);
    expect(result.nextEntries[2]).toBe(last);
    expect(result.nextEntries[1]).toBeUndefined();
    expect(result.removedEntries).toEqual([middle]);
  });

  it("matches duplicate keys in FIFO order inside the unmatched middle", () => {
    const start = { row: "start" };
    const first = { row: 1 };
    const other = { row: "other" };
    const second = { row: 2 };
    const end = { row: "end" };

    const result = reconcileListEntries(
      [start, first, other, second, end],
      ["start", "same", "other", "same", "end"],
      ["new-start", "same", "same", "new-end", "end"],
      5,
    );

    expect(result.nextEntries[0]).toBeUndefined();
    expect(result.nextEntries[1]).toBe(first);
    expect(result.nextEntries[2]).toBe(second);
    expect(result.nextEntries[3]).toBeUndefined();
    expect(result.nextEntries[4]).toBe(end);
    expect(result.removedEntries).toEqual([start, other]);
  });

  it("keeps positive and negative zero as distinct keys", () => {
    const negative = { key: "-0" };

    const result = reconcileListEntries(
      [negative],
      [-0],
      [0],
      1,
    );

    expect(result.nextEntries[0]).toBeUndefined();
    expect(result.removedEntries).toEqual([negative]);
    expect(normalizeListKey(-0)).not.toBe(normalizeListKey(0));
  });

  it("handles emptying and repopulating keyed lists", () => {
    const first = { id: "first" };
    const second = { id: "second" };

    const emptied = reconcileListEntries(
      [first, second],
      ["first", "second"],
      [],
      0,
    );

    expect(emptied.nextEntries).toEqual([]);
    expect(emptied.removedEntries).toEqual([first, second]);

    const repopulated = reconcileListEntries([], [], ["new"], 1);
    expect(repopulated.nextEntries[0]).toBeUndefined();
    expect(repopulated.nextEntries).toHaveLength(1);
    expect(repopulated.removedEntries).toEqual([]);
  });
});
