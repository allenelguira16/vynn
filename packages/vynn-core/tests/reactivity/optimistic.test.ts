import { describe, expect, it } from "vitest";

import { action } from "../../src/reactivity/action";
import { createOptimistic } from "../../src/reactivity/optimistic";
import { $state } from "../../src/reactivity/state";

describe("reactivity/createOptimistic", () => {
  it("shows an action-owned guess and reveals the latest source after success", async () => {
    const name = $state("Ada");
    const [shownName, setShownName] = createOptimistic(() => name.value);
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });

    const save = action(function* () {
      setShownName("Grace");
      expect(shownName.value).toBe("Grace");
      yield gate;
      name.value = "Grace Hopper";
    });

    const result = save();
    expect(shownName.value).toBe("Grace");

    // An authoritative update can arrive while the guess remains visible.
    name.value = "Grace Hopper (server)";
    expect(name.value).toBe("Grace Hopper (server)");
    expect(shownName.value).toBe("Grace");

    resume();
    await result;

    expect(shownName.value).toBe("Grace Hopper");
  });

  it("removes a guess on action failure without changing the source", async () => {
    const count = $state(1);
    const [shownCount, setShownCount] = createOptimistic(() => count.value);
    const failure = new Error("save failed");
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });

    const save = action(function* () {
      setShownCount(10);
      yield gate;
      throw failure;
    });

    const result = save();
    expect(shownCount.value).toBe(10);
    resume();

    await expect(result).rejects.toBe(failure);
    expect(count.value).toBe(1);
    expect(shownCount.value).toBe(1);
  });

  it("isolates overlapping actions and reveals an older guess when a newer one fails", async () => {
    const count = $state(0);
    const [shownCount, setShownCount] = createOptimistic(() => count.value);
    let resumeFirst!: () => void;
    let resumeSecond!: () => void;
    const firstGate = new Promise<void>(resolve => { resumeFirst = resolve; });
    const secondGate = new Promise<void>(resolve => { resumeSecond = resolve; });

    const first = action(function* () {
      setShownCount(1);
      yield firstGate;
    });
    const second = action(function* () {
      setShownCount(2);
      yield secondGate;
      throw new Error("newer action failed");
    });

    const firstResult = first();
    expect(shownCount.value).toBe(1);

    const secondResult = second();
    expect(shownCount.value).toBe(2);

    resumeSecond();
    await expect(secondResult).rejects.toThrow("newer action failed");
    expect(shownCount.value).toBe(1);

    resumeFirst();
    await firstResult;
    expect(shownCount.value).toBe(0);
  });

  it("supersedes older guesses when a newer action commits the source", async () => {
    const name = $state("Ada");
    const [shownName, setShownName] = createOptimistic(() => name.value);
    let resumeFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { resumeFirst = resolve; });

    const first = action(function* () {
      setShownName("older guess");
      yield firstGate;
    });
    const second = action(function* () {
      setShownName("newer guess");
      yield Promise.resolve();
      name.value = "server truth";
    });

    const firstResult = first();
    expect(shownName.value).toBe("older guess");

    await second();
    expect(name.value).toBe("server truth");
    expect(shownName.value).toBe("server truth");

    resumeFirst();
    await firstResult;
    expect(shownName.value).toBe("server truth");
  });

  it("requires optimistic writes to belong to an active action", () => {
    const count = $state(0);
    const [shownCount, setShownCount] = createOptimistic(() => count.value);

    expect(() => setShownCount(1)).toThrow(
      "Optimistic values can only be written inside an active action().",
    );
    expect(shownCount.value).toBe(0);
  });
});
