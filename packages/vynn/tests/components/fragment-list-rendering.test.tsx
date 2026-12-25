// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM, renderToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { FragmentList, type FragmentListItem } from "./fragment-list.fixture";

describe("compiled fragment-root lists", () => {
  it("reconciles both nodes of each positional row and disposes removed row owners", async () => {
    const items = createStateValue<FragmentListItem[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const disposed: number[] = [];
    const onRowDestroy = vi.fn((createdAtIndex: number) => {
      disposed.push(createdAtIndex);
    });
    const host = document.createElement("div");
    const unmount = renderToDOM(
      () => <FragmentList items={items} onRowDestroy={onRowDestroy} />,
      host,
    );

    const rows = (): HTMLLIElement[] => [...host.querySelectorAll<HTMLLIElement>("li")];
    const [aFirst, aSecond, bFirst, bSecond] = rows();

    expect(rows().map((row) => row.textContent)).toEqual([
      "A:first:0",
      "A:second:0",
      "B:first:1",
      "B:second:1",
    ]);
    expect(rows().map((row) => row.getAttribute("data-row"))).toEqual(["a", "a", "b", "b"]);

    items.value = [
      { id: "b", label: "B updated" },
      { id: "a", label: "A updated" },
    ];

    await vi.waitFor(() => {
      expect(rows()).toEqual([aFirst, aSecond, bFirst, bSecond]);
      expect(rows().map((row) => row.textContent)).toEqual([
        "B updated:first:0",
        "B updated:second:0",
        "A updated:first:1",
        "A updated:second:1",
      ]);
    });

    expect(rows().map((row) => row.getAttribute("data-row"))).toEqual(["b", "b", "a", "a"]);
    expect(disposed).toEqual([]);

    items.value = [{ id: "b", label: "B final" }];

    await vi.waitFor(() => {
      expect(rows()).toEqual([aFirst, aSecond]);
      expect(rows().map((row) => row.textContent)).toEqual([
        "B final:first:0",
        "B final:second:0",
      ]);
      expect(disposed).toEqual([1]);
    });

    expect(bFirst!.parentNode).toBeNull();
    expect(bSecond!.parentNode).toBeNull();

    unmount();

    expect(host.childNodes).toHaveLength(0);
    expect(disposed.sort()).toEqual([0, 1]);
    expect(onRowDestroy).toHaveBeenCalledTimes(2);
  });

  it("hydrates adjacent fragment roots and preserves their nodes through positional updates", async () => {
    const items = createStateValue<FragmentListItem[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const disposed: number[] = [];
    const onRowDestroy = vi.fn((createdAtIndex: number) => {
      disposed.push(createdAtIndex);
    });
    const host = document.createElement("div");
    host.innerHTML =
      '<ul>' +
      '<li data-part="first" data-row="a">A<!--$v0-->:first:<!--/-->0<!--$v1--></li>' +
      '<li data-part="second" data-row="a">A<!--$v0-->:second:<!--/-->0<!--$v1--></li>' +
      '<li data-part="first" data-row="b">B<!--$v0-->:first:<!--/-->1<!--$v1--></li>' +
      '<li data-part="second" data-row="b">B<!--$v0-->:second:<!--/-->1<!--$v1--></li>' +
      '<!--$v0-->' +
      '</ul>';

    const serverList = host.querySelector("ul")!;
    const serverRows = [...serverList.querySelectorAll<HTMLLIElement>("li")];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(
      () => <FragmentList items={items} onRowDestroy={onRowDestroy} />,
      host,
    );

    const rows = (): HTMLLIElement[] => [...host.querySelectorAll<HTMLLIElement>("li")];

    expect(host.querySelector("ul")).toBe(serverList);
    expect(rows()).toEqual(serverRows);
    expect(rows().map((row) => row.textContent)).toEqual([
      "A:first:0",
      "A:second:0",
      "B:first:1",
      "B:second:1",
    ]);
    expect(warn).not.toHaveBeenCalled();

    items.value = [
      { id: "b", label: "B updated" },
      { id: "a", label: "A updated" },
    ];

    await vi.waitFor(() => {
      expect(rows()).toEqual(serverRows);
      expect(rows().map((row) => row.textContent)).toEqual([
        "B updated:first:0",
        "B updated:second:0",
        "A updated:first:1",
        "A updated:second:1",
      ]);
    });

    items.value = [{ id: "b", label: "B final" }];

    await vi.waitFor(() => {
      expect(rows()).toEqual(serverRows.slice(0, 2));
      expect(rows().map((row) => row.textContent)).toEqual([
        "B final:first:0",
        "B final:second:0",
      ]);
      expect(disposed).toEqual([1]);
    });

    expect(serverRows[2]!.parentNode).toBeNull();
    expect(serverRows[3]!.parentNode).toBeNull();

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
    expect(disposed.sort()).toEqual([0, 1]);
    expect(onRowDestroy).toHaveBeenCalledTimes(2);
  });
});
