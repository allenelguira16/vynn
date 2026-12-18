// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { $insert } from "@vynn/render";

describe("render child accessors", () => {
  it("updates an accessor in a returned child array independently", () => {
    const parent = document.createElement("div");
    const value = $state("first");
    const owner = createOwner(null, { identity: false });
    let componentRuns = 0;

    try {
      runWithOwner(owner, () => {
        $insert(parent, () => {
          componentRuns++;
          return [
            document.createTextNode("before"),
            () => value.value,
            document.createTextNode("after"),
          ];
        });
      });

      expect(parent.textContent).toBe("beforefirstafter");
      expect(componentRuns).toBe(1);

      value.value = "second";

      expect(parent.textContent).toBe("beforesecondafter");
      expect(componentRuns).toBe(1);
    } finally {
      disposeOwner(owner);
    }
  });

  it("keeps nested fragment accessors in independent child scopes", () => {
    const parent = document.createElement("div");
    const value = $state("initial");
    const owner = createOwner(null, { identity: false });
    let componentRuns = 0;

    try {
      runWithOwner(owner, () => {
        $insert(parent, () => {
          componentRuns++;
          return [
            document.createTextNode("left"),
            [() => value.value],
            document.createTextNode("right"),
          ];
        });
      });

      expect(parent.textContent).toBe("leftinitialright");

      value.value = "updated";

      expect(parent.textContent).toBe("leftupdatedright");
      expect(componentRuns).toBe(1);
    } finally {
      disposeOwner(owner);
    }
  });
});
