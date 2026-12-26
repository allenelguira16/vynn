// @vitest-environment jsdom

import {
  createOwner,
  createStateValue,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "@vynn/reactivity";
import { describe, expect, it, vi } from "vitest";

import { $for } from "../../src/render/$for";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $region } from "../../src/render/$region";

type Item = { id: string; label: string };

describe("render/$for.ts", () => {
  it("moves keyed row ranges, updates index state, and disposes removed rows", async () => {
    const owner = createOwner(null);
    const items = createStateValue<Item[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const disposed: string[] = [];
    let removedRowOwner: object | undefined;

    const rendered = runWithOwner(owner, () =>
      $for(
        () => items.value,
        (item, index) => {
          const id = item.value.id;
          const rowOwner = getOwner();
          if (!rowOwner) throw new Error("Expected the list mapper to run in its row Owner.");
          if (id === "b") removedRowOwner = rowOwner;
          getOwnerCleanups(rowOwner).push(() => disposed.push(id));

          return $region(() => `${item.value.label}:${index.value}`);
        },
        (item) => item.id,
      ),
    );

    const parent = document.createElement("div");
    parent.append(...(rendered as unknown as Node[]));

    const rowTexts = (): Text[] =>
      Array.from(parent.childNodes).filter(
        (node): node is Text => node.nodeType === Node.TEXT_NODE && node.textContent !== "",
      );

    const [aText, bText] = rowTexts();
    expect(rowTexts().map((node) => node.data)).toEqual(["A:0", "B:1"]);
    expect(aText).toBeDefined();
    expect(bText).toBeDefined();

    items.value = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ];

    await vi.waitFor(() => {
      expect(parent.textContent).toBe("B:0A:1");
      expect(rowTexts()).toEqual([bText, aText]);
    });

    expect(rowTexts().map((node) => node.data)).toEqual(["B:0", "A:1"]);
    expect(disposed).toEqual([]);

    items.value = [{ id: "a", label: "A updated" }];

    await vi.waitFor(() => {
      expect(parent.textContent).toBe("A updated:0");
      expect(disposed).toContain("b");
    });

    expect(rowTexts()).toEqual([aText]);
    expect(bText!.parentNode).toBeNull();
    expect(removedRowOwner).toBeDefined();
    expect(
      Object.getOwnPropertySymbols(removedRowOwner!).some(
        (symbol) => symbol.description === "vynn.for.rendered",
      ),
    ).toBe(false);
    expect(aText!.data).toBe("A updated:0");

    items.value = [
      { id: "c", label: "C" },
      { id: "a", label: "A final" },
    ];

    await vi.waitFor(() => {
      expect(parent.textContent).toBe("C:0A final:1");
      expect(rowTexts()).toHaveLength(2);
    });

    expect(rowTexts()[1]).toBe(aText);
    expect(disposed).toEqual(["b"]);

    disposeOwner(owner);

    expect(parent.childNodes).toHaveLength(0);
    expect(disposed.sort()).toEqual(["a", "b", "c"]);
  });

  it("omits unused per-row item and index state fields", () => {
    const owner = createOwner(null);
    const items = createStateValue<Item[]>([{ id: "a", label: "A" }]);
    let rowOwner: object | undefined;

    runWithOwner(owner, () =>
      $for(
        () => items.value,
        (item) => {
          rowOwner = getOwner() ?? undefined;
          return $region(() => item.value.label);
        },
        (item) => item.id,
      ),
    );

    expect(rowOwner).toBeDefined();
    const ownerFields = rowOwner as { cleanups?: unknown[]; disposeCallback?: unknown };
    expect(ownerFields.cleanups).toBeUndefined();
    expect(typeof ownerFields.disposeCallback).toBe("function");
    const descriptions = Object.getOwnPropertySymbols(rowOwner!).map(
      (symbol) => symbol.description,
    );
    expect(descriptions).not.toContain("vynn.for.item-state");
    expect(descriptions).not.toContain("vynn.for.index-state");
    expect(descriptions).toContain("vynn.for.item-value");

    disposeOwner(owner);
    expect(ownerFields.disposeCallback).toBeUndefined();
  });

  it("passes live row props to $cmpnt callbacks at runtime", async () => {
    const owner = createOwner(null);
    const items = createStateValue<Item[]>([{ id: "a", label: "A" }]);
    const Component = $cmpnt((props: Item) => $region(() => props.label));
    const rendered = runWithOwner(owner, () =>
      $for<Item>(() => items.value, Component as never),
    );
    const parent = document.createElement("div");
    parent.append(...(rendered as unknown as Node[]));

    expect(parent.textContent).toBe("A");

    items.value = [{ id: "a", label: "Updated" }];
    await vi.waitFor(() => expect(parent.textContent).toBe("Updated"));

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });

  it("uses positional identity when no key selector is provided", async () => {
    const owner = createOwner(null);
    const items = createStateValue(["first", "second"]);
    const rendered = runWithOwner(owner, () =>
      $for(
        () => items.value,
        (item, index) => $region(() => `${item.value}:${index.value}`),
      ),
    );
    const parent = document.createElement("div");
    parent.append(...(rendered as unknown as Node[]));

    const rowTexts = (): Text[] =>
      Array.from(parent.childNodes).filter(
        (node): node is Text => node.nodeType === Node.TEXT_NODE && node.textContent !== "",
      );
    const [firstText, secondText] = rowTexts();

    items.value = ["updated first", "second"];

    await vi.waitFor(() => expect(parent.textContent).toBe("updated first:0second:1"));

    expect(rowTexts()).toEqual([firstText, secondText]);

    items.value = ["replacement"];

    await vi.waitFor(() => expect(parent.textContent).toBe("replacement:0"));

    expect(rowTexts()).toEqual([firstText]);
    expect(secondText!.parentNode).toBeNull();

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });
});
