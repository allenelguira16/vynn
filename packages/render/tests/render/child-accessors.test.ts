// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { $insert, resolveNode } from "@vynn/render";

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
  it("resolves root fragment accessors into independent ranges", () => {
    const parent = document.createElement("div");
    const value = $state("root-first");
    const owner = createOwner(null, { identity: false });
    let appRuns = 0;

    try {
      const nodes = runWithOwner(owner, () => resolveNode(() => {
        appRuns++;
        return [() => value.value];
      }));
      parent.append(...nodes);

      expect(parent.textContent).toBe("root-first");
      expect(appRuns).toBe(1);

      value.value = "root-second";

      expect(parent.textContent).toBe("root-second");
      expect(appRuns).toBe(1);
    } finally {
      disposeOwner(owner);
    }
  });

  it("updates scalar accessors in a retained Text node inside stable boundaries", () => {
    const parent = document.createElement("div");
    const value = $state("before");
    const owner = createOwner(null, { identity: false });

    try {
      runWithOwner(owner, () => {
        $insert(parent, () => [
          () => value.value,
          document.createTextNode("after"),
        ]);
      });

      const start = parent.firstChild;
      const text = parent.childNodes[1];
      const end = parent.childNodes[2];
      expect(parent.childNodes).toHaveLength(4);
      expect(text?.nodeType).toBe(Node.TEXT_NODE);

      value.value = "changed";

      expect(parent.firstChild).toBe(start);
      expect(parent.childNodes[1]).toBe(text);
      expect(parent.childNodes[2]).toBe(end);
      expect(parent.childNodes).toHaveLength(4);
      expect(parent.textContent).toBe("changedafter");
    } finally {
      disposeOwner(owner);
    }
  });

  it("reconciles scalar and structured values inside the same child slot", () => {
    const parent = document.createElement("div");
    const state = $state("text");
    const owner = createOwner(null, { identity: false });
    const strong = document.createElement("strong");
    strong.textContent = "node";

    try {
      runWithOwner(owner, () => {
        $insert(parent, () => [
          () => state.value === "node" ? strong : state.value,
          document.createTextNode("tail"),
        ]);
      });

      expect(parent.textContent).toBe("texttail");

      state.value = "node";
      expect(parent.textContent).toBe("nodetail");
      expect(parent.lastChild?.textContent).toBe("tail");

      state.value = "again";
      expect(parent.textContent).toBe("againtail");
      expect(parent.lastChild?.textContent).toBe("tail");
    } finally {
      disposeOwner(owner);
    }
  });

  it("removes accessor output when its parent owner is disposed", () => {
    const parent = document.createElement("div");
    const value = $state("mounted");
    const owner = createOwner(null, { identity: false });

    runWithOwner(owner, () => {
      $insert(parent, () => [() => value.value]);
    });

    expect(parent.textContent).toBe("mounted");

    disposeOwner(owner);
    expect(parent.textContent).toBe("");

    value.value = "after disposal";
    expect(parent.textContent).toBe("");
  });

  it("updates only the accessor whose dependencies changed", () => {
    const parent = document.createElement("div");
    const first = $state("first");
    const second = $state("second");
    const owner = createOwner(null, { identity: false });
    let firstReads = 0;
    let secondReads = 0;
    let parentRuns = 0;

    try {
      runWithOwner(owner, () => {
        $insert(parent, () => {
          parentRuns++;
          return [
            () => {
              firstReads++;
              return first.value;
            },
            () => {
              secondReads++;
              return second.value;
            },
          ];
        });
      });

      expect(parent.textContent).toBe("firstsecond");
      expect([firstReads, secondReads, parentRuns]).toEqual([1, 1, 1]);

      first.value = "updated";

      expect(parent.textContent).toBe("updatedsecond");
      expect([firstReads, secondReads, parentRuns]).toEqual([2, 1, 1]);
    } finally {
      disposeOwner(owner);
    }
  });

});
