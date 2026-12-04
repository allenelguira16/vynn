// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $for } from "../../src/render/$for";
import { $if } from "../../src/render/$if";
import { $insert } from "../../src/render/$insert";
import { $state } from "../../src/reactivity/state";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("render conditional and list runtime branches", () => {
  it("updates short-circuit text values without an alternate branch", () => {
    const container = document.createElement("div");
    const condition = $state<unknown>(0);
    let paragraph!: HTMLParagraphElement;

    const unmount = renderToDOM(() => {
      paragraph = document.createElement("p");
      $insert(
        paragraph,
        () => $if(
          () => condition.value,
          () => document.createTextNode("visible"),
        ),
      );
      return paragraph;
    }, container);

    expect(paragraph.textContent).toBe("0");

    condition.value = true;
    expect(paragraph.textContent).toBe("visible");

    condition.value = 0;
    expect(paragraph.textContent).toBe("0");

    condition.value = false;
    expect(paragraph.textContent).toBe("");

    condition.value = Number.NaN;
    expect(paragraph.textContent).toBe("NaN");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("warns about a missing list key only once per list", () => {
    const container = document.createElement("div");
    const items = $state(["first", "second"]);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          item => {
            const row = document.createElement("li");
            row.textContent = item;
            return row;
          },
          undefined,
          true,
        ),
      );
      return list;
    }, container);

    expect(list.textContent).toBe("firstsecond");
    expect(warning).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("Each child in a list should have a unique `key` prop"),
    );

    items.value = ["updated", "second", "third"];

    expect(list.textContent).toBe("updatedsecondthird");
    expect(warning).toHaveBeenCalledOnce();

    unmount();
  });

  it("renders stable rows without allocating reactive index state", () => {
    const container = document.createElement("div");
    const items = $state([1, 2]);
    const rendered: number[] = [];
    let list!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      list = document.createElement("ul");
      $insert(
        list,
        () => $for(
          () => items.value,
          (item: number) => {
            rendered.push(item);
            const row = document.createElement("li");
            row.textContent = String(item);
            return row;
          },
          undefined,
          false,
          true,
          false,
        ),
      );
      return list;
    }, container);

    expect(list.textContent).toBe("12");
    expect(rendered).toEqual([1, 2]);

    items.value = [2, 3];

    expect(list.textContent).toBe("23");
    expect(rendered).toEqual([1, 2, 3]);

    unmount();
  });
});
