// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $state } from "../../src/reactivity/state";
import { $insert } from "../../src/render/$insert";
import { $nodes } from "../../src/render/$nodes";

describe("render/$nodes.ts range behavior", () => {
  it("coalesces adjacent primitive text and reuses the retained Text node", () => {
    const container = document.createElement("div");
    const value = $state("Before");
    let root!: HTMLElement;
    let range!: Node[];

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      range = $nodes(() => ["Name: ", value.value, " Hi "]) as unknown as Node[];
      $insert(root, () => range);
      return root;
    }, container);

    const text = range[1] as Text;

    expect(range).toHaveLength(3);
    expect(root.textContent).toBe("Name: Before Hi ");

    value.value = "After";

    expect(root.textContent).toBe("Name: After Hi ");
    expect(range[1]).toBe(text);
    expect(text.data).toBe("Name: After Hi ");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("updates nested range content while preserving its boundary markers", () => {
    const container = document.createElement("div");
    const value = $state("Before");
    let root!: HTMLElement;
    let range!: Node[];

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      range = $nodes(() => document.createTextNode(value.value)) as unknown as Node[];
      $insert(root, () => range);
      return root;
    }, container);

    const start = range[0]!;
    const initialText = range[1]!;
    const end = range[range.length - 1]!;

    expect(root.firstChild).toBe(start);
    expect(root.lastChild).toBe(end);
    expect(root.textContent).toBe("Before");

    value.value = "After";

    expect(root.textContent).toBe("After");
    expect(root.firstChild).toBe(start);
    expect(root.lastChild).toBe(end);
    expect(initialText.parentNode).toBeNull();
    expect(start.nextSibling).not.toBe(initialText);

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("removes a complete nested range when its parent range changes", () => {
    const container = document.createElement("div");
    const visible = $state(true);
    const nestedValue = $state("Nested content");
    let root!: HTMLElement;
    let nestedRange!: Node[];

    const unmount = renderToDOM(() => {
      root = document.createElement("main");

      const nested = $nodes(
        () => document.createTextNode(nestedValue.value),
      );
      nestedRange = nested as unknown as Node[];

      const parentRange = $nodes(
        () =>
          visible.value
            ? nested
            : document.createTextNode("Hidden content"),
      );

      $insert(root, () => parentRange);
      return root;
    }, container);

    const nestedStart = nestedRange[0]!;
    const nestedEnd = nestedRange[nestedRange.length - 1]!;

    expect(root.textContent).toBe("Nested content");
    expect(nestedStart.parentNode).toBe(root);
    expect(nestedEnd.parentNode).toBe(root);

    visible.value = false;

    expect(root.textContent).toBe("Hidden content");
    expect(nestedStart.parentNode).toBeNull();
    expect(nestedEnd.parentNode).toBeNull();

    nestedValue.value = "Updated while detached";
    expect(root.textContent).toBe("Hidden content");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("ignores an outdated initial commit when newer content has already rendered", async () => {
    const container = document.createElement("div");
    const value = $state("Initial");
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");

      const range = $nodes(() => document.createTextNode(value.value));
      $insert(root, () => range);

      // The initial range commit was queued before its markers were mounted.
      // A newer evaluation must invalidate that queued work.
      value.value = "Latest";

      return root;
    }, container);

    await Promise.resolve();

    expect(root.textContent).toBe("Latest");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });
});
