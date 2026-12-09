/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { $state, type State } from "../src/reactivity/state";
import { $for, $if, $cache } from "../src/render/flow";
import { hasNodeOwner } from "../src/render/component";
import { $insert } from "../src/render/insert";
import { renderToServer } from "../src/server/render-to-server";

afterEach(() => vi.unstubAllEnvs());

describe("flow control edge cases", () => {
  it("renders SSR condition branches and preserves non-boolean short-circuit values", async () => {
    vi.stubEnv("SSR", true);

    await expect(renderToServer(() => $if(() => true, () => "yes", () => "no")))
      .resolves.toMatchObject({ body: "yes" });
    await expect(renderToServer(() => $if(() => false, () => "yes", () => "no")))
      .resolves.toMatchObject({ body: "no" });
    await expect(renderToServer(() => $if(() => false, () => "yes")))
      .resolves.toMatchObject({ body: "" });
    await expect(renderToServer(() => $if(() => 0, () => "yes")))
      .resolves.toMatchObject({ body: "0" });
  });

  it("renders keyed and unkeyed SSR lists and warns only for a non-empty unkeyed list", async () => {
    vi.stubEnv("SSR", true);
    vi.stubEnv("DEV", true);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unkeyed = await renderToServer(() => $for(
      () => [1, 2],
      (item, index) => String(item) + ":" + index.value,
      undefined,
      true
    ));
    const empty = await renderToServer(() => $for(
      () => [],
      item => String(item),
      undefined,
      true
    ));
    const keyed = await renderToServer(() => $for(
      () => [{ id: "a" }, { id: "b" }],
      (item, index) => item.value.id + index.value,
      item => item.id
    ));

    expect(unkeyed.body).toBe("1:0<!--/-->2:1");
    expect(empty.body).toBe("");
    expect(keyed.body).toBe("a0<!--/-->b1");
    expect(warning).toHaveBeenCalledTimes(1);
    warning.mockRestore();
  });

  it("warns once for duplicate client keys and still renders each row", () => {
    vi.stubEnv("SSR", false);
    vi.stubEnv("DEV", true);
    const target = document.createElement("main");
    const items = $state([1, 2]);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        item => {
          const row = document.createElement("li");
          row.textContent = String(item.value);
          return row;
        },
        () => "duplicate"
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("12");
    expect(warning).toHaveBeenCalledTimes(1);

    items.value = [3, 4, 5];
    expect(target.textContent).toBe("345");
    expect(warning).toHaveBeenCalledTimes(1);

    dispose();
    warning.mockRestore();
  });

  it("supports stable rows without creating index state and disposes stale row owners", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    const items = $state([1, 2]);
    const destroyed: number[] = [];
    const rows: HTMLLIElement[] = [];

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item: State<number>) => {
          const row = document.createElement("li");
          row.textContent = String(item.value);
          rows.push(row);
          onDestroy(() => destroyed.push(item.value));
          return row;
        },
        item => item,
        false,
        true,
        false
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("12");
    expect(rows).toHaveLength(2);

    items.value = [2];
    expect(target.textContent).toBe("2");
    expect(destroyed).toEqual([1]);

    dispose();
    expect(destroyed).toEqual([1, 2]);
  });

  it("updates non-boolean short-circuit values without changing branch identity", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    const condition = $state<unknown>("initial");
    const App = () => $if(
      () => condition.value,
      () => document.createTextNode("visible")
    );

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("visible");

    condition.value = 0;
    expect(target.textContent).toBe("0");

    condition.value = null;
    expect(target.textContent).toBe("");

    condition.value = "again";
    expect(target.textContent).toBe("visible");

    dispose();
  });

  it("registers nested stable-row DOM nodes with the row owner", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    const items = $state([1]);
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = "nested";
    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item: State<number>) => {
          void item.value;
          return [row, [label]] as never;
        },
        item => item,
        false,
        true
      ));
      return list;
    };

    const dispose = renderToDOM(App, target);
    expect(hasNodeOwner(row)).toBe(true);
    expect(hasNodeOwner(label)).toBe(true);

    dispose();
    expect(hasNodeOwner(row)).toBe(false);
    expect(hasNodeOwner(label)).toBe(false);
  });

  it("memoizes cache factories even when the cached value is undefined", () => {
    let calls = 0;
    const cached = $cache(() => {
      calls++;
      return undefined;
    });

    expect(cached()).toBeUndefined();
    expect(cached()).toBeUndefined();
    expect(calls).toBe(1);
  });

  it("disposes rows created earlier in a failed reconciliation", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    const items = $state([1, 2]);
    const destroyed: number[] = [];

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value,
        (item: State<number>) => {
          if (item.value === 2) throw new Error("row construction failed");
          const row = document.createElement("li");
          onDestroy(() => destroyed.push(item.value));
          return row;
        },
        item => item
      ));
      return list;
    };

    expect(() => renderToDOM(App, target)).toThrow("row construction failed");
    expect(destroyed).toEqual([1]);
  });
});
