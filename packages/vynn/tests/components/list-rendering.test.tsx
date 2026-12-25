// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM, renderToDOM } from "@vynn/client";
import { createStateValue, type State } from "@vynn/reactivity";

type Item = { id: string; label: string };

function List(props: { items: State<Item[]> }) {
  return (
    <ul>
      {props.items.value.map((item, index) => (
        <li key={item.id} data-key={item.id}>
          {item.label}:{index}
        </li>
      ))}
    </ul>
  );
}

describe("compiled keyed JSX lists", () => {
  it("preserves row DOM identity and updates item and index bindings across reorder", async () => {
    const items = createStateValue<Item[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const host = document.createElement("div");
    const unmount = renderToDOM(() => <List items={items} />, host);

    const rows = (): HTMLLIElement[] => [...host.querySelectorAll<HTMLLIElement>("li")];
    const [aRow, bRow] = rows();

    expect(rows().map((row) => row.textContent)).toEqual(["A:0", "B:1"]);
    expect(aRow?.getAttribute("data-key")).toBe("a");
    expect(bRow?.getAttribute("data-key")).toBe("b");
    expect(aRow?.hasAttribute("key")).toBe(false);

    items.value = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ];

    await vi.waitFor(() => {
      expect(rows()).toEqual([bRow, aRow]);
      expect(rows().map((row) => row.textContent)).toEqual(["B:0", "A:1"]);
    });

    items.value = [{ id: "a", label: "A updated" }];

    await vi.waitFor(() => {
      expect(rows()).toEqual([aRow]);
      expect(aRow?.textContent).toBe("A updated:0");
    });

    expect(bRow?.parentNode).toBeNull();

    unmount();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates server-rendered keyed rows and preserves their DOM identity on reorder", async () => {
    const items = createStateValue<Item[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const host = document.createElement("div");
    host.innerHTML =
      '<ul>' +
      '<li data-key="a">A<!--$v0-->:<!--/-->0<!--$v1--></li>' +
      '<li data-key="b">B<!--$v0-->:<!--/-->1<!--$v1--></li>' +
      '<!--$v0-->' +
      '</ul>';

    const serverList = host.querySelector("ul")!;
    const serverRows = [...serverList.querySelectorAll<HTMLLIElement>("li")];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(() => <List items={items} />, host);

    const rows = (): HTMLLIElement[] => [...host.querySelectorAll<HTMLLIElement>("li")];

    expect(host.querySelector("ul")).toBe(serverList);
    expect(rows()).toEqual(serverRows);
    expect(rows().map((row) => row.textContent)).toEqual(["A:0", "B:1"]);
    expect(warn).not.toHaveBeenCalled();

    items.value = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ];

    await vi.waitFor(() => {
      expect(rows()).toEqual([serverRows[1], serverRows[0]]);
      expect(rows().map((row) => row.textContent)).toEqual(["B:0", "A:1"]);
    });

    items.value = [{ id: "a", label: "A updated" }];

    await vi.waitFor(() => {
      expect(rows()).toEqual([serverRows[0]]);
      expect(serverRows[0]?.textContent).toBe("A updated:0");
    });

    expect(serverRows[1]?.parentNode).toBeNull();

    unmount();
    warn.mockRestore();
    expect(host.childNodes).toHaveLength(0);
  });
});
