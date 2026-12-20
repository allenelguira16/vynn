// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $state } from "@vynn/reactivity";
import { $insert } from "@vynn/render";
import { $nodes } from "@vynn/render";
import type { JSX } from "@vynn/render";

describe("render/$nodes.ts range behavior", () => {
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

  it("reuses resolver-owned text nodes inside a dynamic range", () => {
    const container = document.createElement("div");
    const span = document.createElement("span");
    span.textContent = "stable element";
    const value = $state<JSX.Element>(["before", span, "tail"]);
    let root!: HTMLElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("main");
      const range = $nodes(() => value.value);
      $insert(root, () => range);
      return root;
    }, container);

    const start = root.firstChild!;
    const firstText = start.nextSibling!;
    const lastText = root.childNodes[3]!;
    const end = root.lastChild!;

    expect(root.textContent).toBe("beforestable elementtail");
    expect(firstText).toBeInstanceOf(Text);
    expect(lastText).toBeInstanceOf(Text);

    value.value = ["after", span, "updated tail"];

    expect(root.firstChild).toBe(start);
    expect(root.childNodes[1]).toBe(firstText);
    expect(root.childNodes[2]).toBe(span);
    expect(root.childNodes[3]).toBe(lastText);
    expect(root.lastChild).toBe(end);
    expect(firstText.textContent).toBe("after");
    expect(lastText.textContent).toBe("updated tail");
    expect(root.textContent).toBe("afterstable elementupdated tail");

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
