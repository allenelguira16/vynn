// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { $state, $store, getOwner, onDestroy, onMount } from "@vynn/reactivity";
import {
  serializeResourceSnapshotValue,
  registerResourceCodec,
  NotReadyError,
} from "@vynn/reactivity/internal";
import { $attr, $child, $cmpnt, $for, $insert, $staticTemplate, $template, $text } from "@vynn/render";
import { getRenderOwnerResourceScope, withRenderAttempt, withRenderHost } from "@vynn/render/internal";
import { createDOMRenderHost } from "../src/dom-host";
import { createOwner, disposeOwner } from "@vynn/reactivity";
import { hydrateToDOM } from "../src/hydrate-to-dom";
import { lazy } from "../../vynn/src/lazy";
import { Await } from "../../vynn/src/await";

afterEach(() => {
  vi.unstubAllGlobals();
  delete (document.defaultView as (Window & { $AD?: Record<string, unknown> }) | null)?.$AD;
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("@vynn/client hydrateToDOM", () => {
  it("decodes tagged server resource values before hydration seeds state", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main>SSR</main>";
    const serverValue: {
      createdAt: Date;
      selected: Set<string>;
      lookup: Map<string, number>;
      revision: bigint;
      missing: string | undefined;
    } = {
      createdAt: new Date("2026-11-29T00:00:00.000Z"),
      selected: new Set(["one", "two"]),
      lookup: new Map([["answer", 42]]),
      revision: 12n,
      missing: undefined,
    };
    const encoded = serializeResourceSnapshotValue(serverValue);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) throw new Error("Expected test resource value to be serializable.");
    (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
      "0.0.0": encoded.value,
    };

    let initializerRuns = 0;
    let state!: ReturnType<typeof $state<typeof serverValue>>;
    const unmount = hydrateToDOM(() => {
      state = $state(() => {
        initializerRuns++;
        return Promise.resolve({
          createdAt: new Date("client"),
          selected: new Set<string>(),
          lookup: new Map<string, number>(),
          revision: 0n,
          missing: "client fallback",
        });
      });
      return $staticTemplate("<main>SSR</main>")();
    }, root);

    expect(initializerRuns).toBe(0);
    expect(state.value.createdAt).toEqual(serverValue.createdAt);
    expect(state.value.selected).toEqual(serverValue.selected);
    expect(state.value.lookup).toEqual(serverValue.lookup);
    expect(state.value.revision).toBe(12n);
    expect(state.value.missing).toBeUndefined();

    unmount();
  });


  it("hydrates application-defined resource values through a registered codec", () => {
    class UserID {
      constructor(readonly value: string) {}
    }
    const unregister = registerResourceCodec<UserID>({
      tag: "client-user-id",
      test: (value): value is UserID => value instanceof UserID,
      serialize: value => value.value,
      deserialize: value => new UserID(String(value)),
    });

    try {
      const root = document.createElement("div");
      root.innerHTML = "<main>SSR</main>";
      const encoded = serializeResourceSnapshotValue({ primary: new UserID("user-42") });
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) throw new Error("Expected custom resource value to serialize.");
      (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
        "0.0.0": encoded.value,
      };

      let state!: ReturnType<typeof $state<{ primary: UserID }>>;
      const unmount = hydrateToDOM(() => {
        state = $state(() => Promise.resolve({
          primary: new UserID("client-fallback"),
        }));
        return $staticTemplate("<main>SSR</main>")();
      }, root);

      expect(state.value.primary).toBeInstanceOf(UserID);
      expect(state.value.primary.value).toBe("user-42");
      unmount();
    } finally {
      unregister();
    }
  });

  it("hydrates async state from the server resource snapshot", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main>SSR</main>";
    (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
      "0.0.0": "server value",
    };

    let initializerRuns = 0;
    let state!: ReturnType<typeof $state<string>>;
    const unmount = hydrateToDOM(() => {
      state = $state(() => {
        initializerRuns++;
        return Promise.resolve("client value");
      });
      return $staticTemplate("<main>SSR</main>")();
    }, root);

    expect(state.value).toBe("server value");
    expect(initializerRuns).toBe(0);
    expect(Object.keys(
      (document.defaultView as (Window & { $AD?: Record<string, unknown> }) | null)?.$AD ?? {},
    )).toHaveLength(0);

    unmount();
  });
  it("hydrates pending keyed lists whose row root is a component", async () => {
    type Pokemon = { id: number; name: string; url: string };
    type Catalog = { results: Pokemon[] };

    let resolveCatalog!: (value: Catalog) => void;
    const catalogPromise = new Promise<Catalog>(resolve => {
      resolveCatalog = resolve;
    });

    const root = document.createElement("div");
    root.innerHTML =
      "<table><tbody>" +
      "<tr><td>1<!--$v0--></td><td>Bulbasaur<!--$v0--></td><td>/pokemon/1<!--$v0--></td></tr>" +
      "<tr><td>2<!--$v0--></td><td>Ivysaur<!--$v0--></td><td>/pokemon/2<!--$v0--></td></tr>" +
      "<!--$v0--></tbody></table>";
    const serverRows = Array.from(root.querySelectorAll("tr"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const Row = $cmpnt((props: { name: string; url: string; index: number }) => {
      const row = $template<HTMLTableRowElement>(
        "<tr><td><!--$v0--></td><td><!--$v0--></td><td><!--$v0--></td></tr>",
      )();
      $insert(row.cells[0]!, () => props.index + 1, "0");
      $insert(row.cells[1]!, () => props.name, "0");
      $insert(row.cells[2]!, () => props.url, "0");
      return row;
    });

    const App = () => {
      const catalog = $store(() => catalogPromise);
      const table = $template<HTMLTableElement>(
        "<table><tbody><!--$v0--></tbody></table>",
      )();
      const tbody = $child<HTMLTableSectionElement>(table);
      $insert(tbody, () => $for(
        () => catalog.results,
        (item, index) => Row({
          get name() { return item.value.name; },
          get url() { return item.value.url; },
          get index() { return index.value; },
        }),
        item => item.id,
        true,
        true,
        true,
        true,
      ), "0");
      return table;
    };

    const unmount = hydrateToDOM(App, root);

    // The client resource is pending, but the server rows must remain in place
    // until the keyed list can resume and claim them.
    expect(Array.from(root.querySelectorAll("tr"))).toEqual(serverRows);

    resolveCatalog({
      results: [
        { id: 1, name: "Bulbasaur", url: "/pokemon/1" },
        { id: 2, name: "Ivysaur", url: "/pokemon/2" },
      ],
    });
    await vi.waitFor(() => {
      expect(root.querySelectorAll("tr")).toHaveLength(2);
      expect(root.textContent).toContain("Bulbasaur");
      expect(root.textContent).toContain("Ivysaur");
    });

    const hydratedRows = Array.from(root.querySelectorAll("tr"));
    expect(hydratedRows[0]).toBe(serverRows[0]);
    expect(hydratedRows[1]).toBe(serverRows[1]);
    expect(root.textContent).toContain("/pokemon/1");
    expect(root.textContent).toContain("/pokemon/2");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("hydrates pending keyed component rows inside a lazy route", async () => {
    type Pokemon = { id: number; name: string; url: string };
    type Catalog = { results: Pokemon[] };

    const moduleId = "src/pages/poke-dex-component-row/page.tsx";
    const lazyID = "module:" + encodeURIComponent(moduleId) + ":0";
    let resolveCatalog!: (value: Catalog) => void;
    const catalogPromise = new Promise<Catalog>(resolve => {
      resolveCatalog = resolve;
    });

    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:" + lazyID + "-->" +
      "<table><tbody>" +
      "<tr><td>1<!--$v0--></td><td>Bulbasaur<!--$v0--></td><td>/pokemon/1<!--$v0--></td></tr>" +
      "<tr><td>2<!--$v0--></td><td>Ivysaur<!--$v0--></td><td>/pokemon/2<!--$v0--></td></tr>" +
      "<!--$v0--></tbody></table>" +
      "<!--vynn:lazy:end:" + lazyID + "-->";
    const serverRows = Array.from(root.querySelectorAll("tr"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const Row = $cmpnt((props: { name: string; url: string; index: number }) => {
      const row = $template<HTMLTableRowElement>(
        "<tr><td><!--$v0--></td><td><!--$v0--></td><td><!--$v0--></td></tr>",
      )();
      $insert(row.cells[0]!, () => props.index + 1, "0");
      $insert(row.cells[1]!, () => props.name, "0");
      $insert(row.cells[2]!, () => props.url, "0");
      return row;
    });

    const Page = $cmpnt(() => {
      const catalog = $store(() => catalogPromise);
      const table = $template<HTMLTableElement>(
        "<table><tbody><!--$v0--></tbody></table>",
      )();
      const tbody = $child<HTMLTableSectionElement>(table);
      $insert(tbody, () => $for(
        () => catalog.results,
        (item, index) => Row({
          get name() { return item.value.name; },
          get url() { return item.value.url; },
          get index() { return index.value; },
        }),
        item => item.id,
        true,
        true,
        true,
        true,
      ), "0");
      return table;
    });

    const Lazy = lazy(() => Promise.resolve({ default: Page }), undefined, moduleId);
    const preload = (Lazy as typeof Lazy & { preload: () => Promise<unknown> }).preload;
    await preload();

    const unmount = hydrateToDOM(() => Lazy({}), root);

    expect(Array.from(root.querySelectorAll("tr"))).toEqual(serverRows);

    resolveCatalog({
      results: [
        { id: 1, name: "Bulbasaur", url: "/pokemon/1" },
        { id: 2, name: "Ivysaur", url: "/pokemon/2" },
      ],
    });
    await vi.waitFor(() => {
      expect(root.querySelectorAll("tr")).toHaveLength(2);
      expect(root.textContent).toContain("Bulbasaur");
      expect(root.textContent).toContain("Ivysaur");
    });

    const hydratedRows = Array.from(root.querySelectorAll("tr"));
    expect(hydratedRows[0]).toBe(serverRows[0]);
    expect(hydratedRows[1]).toBe(serverRows[1]);
    expect(root.textContent).toContain("/pokemon/1");
    expect(root.textContent).toContain("/pokemon/2");
    expect(warn).not.toHaveBeenCalled();
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    unmount();
  });

  it("hydrates keyed Await rows from a markerless legacy SSR slot without duplicating them", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<table><tbody>" +
      "<tr><td>Bulbasaur<!--$v0--></td></tr>" +
      "<tr><td>Ivysaur<!--$v0--></td></tr>" +
      "<!--$v0--></tbody></table>";
    const serverRows = Array.from(root.querySelectorAll("tr"));
    const items = [
      { id: 1, name: "Bulbasaur" },
      { id: 2, name: "Ivysaur" },
    ];
    let fallbackEvaluations = 0;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => Await({
      get fallback() {
        fallbackEvaluations++;
        return $template<Element>("<span>Loading...</span>")();
      },
      children: () => {
        const table = $template<HTMLTableElement>(
          "<table><tbody><!--$v0--></tbody></table>",
        )();
        const tbody = $child<HTMLTableSectionElement>(table);
        $insert(tbody, () => $for(
          () => items,
          item => {
            const row = $template<HTMLTableRowElement>(
              "<tr><td><!--$v0--></td></tr>",
            )();
            const cell = $child<HTMLTableCellElement>(row);
            $insert(cell, () => item.value.name, "0");
            return row;
          },
          item => item.id,
          true,
          false,
          true,
          true,
        ), "0");
        return table;
      },
    }), root);

    const hydratedRows = Array.from(root.querySelectorAll("tr"));
    expect(hydratedRows).toHaveLength(2);
    expect(hydratedRows[0]).toBe(serverRows[0]);
    expect(hydratedRows[1]).toBe(serverRows[1]);
    expect(fallbackEvaluations).toBe(0);
    expect(root.textContent).toContain("Bulbasaur");
    expect(root.textContent).toContain("Ivysaur");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("resumes keyed Await rows against their SSR slot after the root hydration pass", async () => {
    let resolveCatalog!: (value: {
      results: Array<{ id: number; name: string }>;
    }) => void;
    const catalogPromise = new Promise<{ results: Array<{ id: number; name: string }> }>(
      resolve => { resolveCatalog = resolve; },
    );
    const root = document.createElement("div");
    root.innerHTML =
      "<main><table><tbody>" +
      "<tr><td>Bulbasaur<!--$v0--></td></tr>" +
      "<tr><td>Ivysaur<!--$v0--></td></tr>" +
      "<!--$v0--></tbody></table><!--$v0--></main>";
    const serverRows = Array.from(root.querySelectorAll("tr"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => {
      const catalog = $store(() => catalogPromise);
      const main = $template<HTMLElement>("<main><!--$v0--></main>")();
      $insert(main, () => Await({
        // The server already rendered resolved content. Keep this focused on
        // retaining the slot claim cursor while the client resource settles.
        fallback: null,
        children: () => {
          const table = $template<HTMLTableElement>(
            "<table><tbody><!--$v0--></tbody></table>",
          )();
          const tbody = $child<HTMLTableSectionElement>(table);
          $insert(tbody, () => $for(
            () => catalog.results,
            item => {
              const row = $template<HTMLTableRowElement>(
                "<tr><td><!--$v0--></td></tr>",
              )();
              const cell = $child<HTMLTableCellElement>(row);
              $insert(cell, () => item.value.name, "0");
              return row;
            },
            item => item.id,
            true,
            false,
            true,
            true,
          ), "0");
          return table;
        },
      }), "0");
      return main;
    }, root);

    // The promise settles after hydrateToDOM has called finishHydration().
    expect(root.querySelectorAll("tr")).toHaveLength(0);

    resolveCatalog({
      results: [
        { id: 1, name: "Bulbasaur" },
        { id: 2, name: "Ivysaur" },
      ],
    });
    await catalogPromise;
    await vi.waitFor(() => {
      expect(root.querySelectorAll("tr")).toHaveLength(2);
    });

    const hydratedRows = Array.from(root.querySelectorAll("tr"));
    expect(hydratedRows).toHaveLength(2);
    expect(hydratedRows[0]).toBe(serverRows[0]);
    expect(hydratedRows[1]).toBe(serverRows[1]);
    expect(root.textContent).toContain("Bulbasaur");
    expect(root.textContent).toContain("Ivysaur");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("hydrates Await content from a lazy module resource snapshot without showing fallback", async () => {
    const moduleId = "src/pages/poke-dex-await/page.tsx";
    const lazyID = "module:" + encodeURIComponent(moduleId) + ":0";
    const resourceID = lazyID + ".0.2";
    const encoded = serializeResourceSnapshotValue({ label: "Server resolved" });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) throw new Error("Expected the lazy module resource to be serializable.");

    (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
      [resourceID]: encoded.value,
    };

    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:" + lazyID + "--><p>Server resolved<!--$v0--></p>" +
      "<!--vynn:lazy:end:" + lazyID + "-->";
    const serverParagraph = root.querySelector("p")!;
    let initializerRuns = 0;
    let fallbackEvaluations = 0;
    let observedScope: string | undefined;

    const Page = $cmpnt(() => {
      const owner = getOwner();
      if (!owner) throw new Error("Expected the lazy component to have an Owner.");
      observedScope = getRenderOwnerResourceScope(owner);
      $state("https://pokeapi.co/api/v2/pokemon/?offset=1100&limit=20");
      $state(() => "name");
      $state(() => "asc");
      const data = $store(() => {
        initializerRuns++;
        return Promise.resolve({ label: "Client fallback data" });
      });
      return Await({
        get fallback() {
          fallbackEvaluations++;
          return $template<Element>("<span>Loading PokeDex...</span>")();
        },
        children: () => {
          const paragraph = $template<Element>("<p><!--$v0--></p>")();
          $insert(paragraph, () => data.label, "0");
          return paragraph;
        },
      });
    });
    const Lazy = lazy(() => Promise.resolve({ default: Page }), undefined, moduleId);
    const preload = (Lazy as typeof Lazy & { preload: () => Promise<unknown> }).preload;
    await preload();

    const unmount = hydrateToDOM(() => Lazy({}), root);

    expect(observedScope).toBe(lazyID);
    expect(initializerRuns).toBe(0);
    expect(fallbackEvaluations).toBe(0);
    expect(root.querySelector("p")).toBe(serverParagraph);
    expect(root.querySelector("span")).toBeNull();
    expect(root.textContent).toBe("Server resolved");
    expect(initializerRuns).toBe(0);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    unmount();
  });

  it("hydrates a table row when nested and direct slots share an ID", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<table><tbody><tr><td>First<!--$v0--></td><td>Second</td><!--$v0--></tr><!--$v0--></tbody></table>";
    const serverRow = root.querySelector("tr")!;
    const serverCells = Array.from(serverRow.cells);

    const App = () => {
      const table = $template<HTMLTableElement>(
        "<table><tbody><!--$v0--></tbody></table>",
      )();
      const tbody = table.tBodies[0]!;
      $insert(tbody, () => {
        const row = $template<HTMLTableRowElement>(
          "<tr><td><!--$v0--></td><!--$v0--></tr>",
        )();
        $insert(row.cells[0]!, "First", "0");
        $insert(
          row,
          () => $template<HTMLTableCellElement>("<td>Second</td>")(),
          "0",
        );
        return row;
      }, "0");
      return table;
    };

    const unmount = hydrateToDOM(App, root);

    expect(root.querySelector("tr")).toBe(serverRow);
    expect(serverRow.cells).toHaveLength(2);
    expect(serverRow.cells[0]).toBe(serverCells[0]);
    expect(serverRow.cells[0]?.querySelector("td")).toBeNull();
    expect(serverRow.cells[1]).toBe(serverCells[1]);
    expect(serverRow.textContent).toBe("FirstSecond");
    unmount();
  });

  it("hydrates keyed Await rows inside a lazy module from the server resource snapshot", async () => {
    const moduleId = "src/pages/poke-dex-await/page.tsx";
    const lazyID = "module:" + encodeURIComponent(moduleId) + ":0";
    const resourceID = lazyID + ".0.2";
    const items = [
      { id: 1, name: "Bulbasaur" },
      { id: 2, name: "Ivysaur" },
    ];
    const encoded = serializeResourceSnapshotValue({ results: items });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) throw new Error("Expected the keyed-list resource to be serializable.");

    (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
      [resourceID]: encoded.value,
    };

    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:" + lazyID + "-->" +
      "<table><tbody>" +
      "<tr><td>Bulbasaur<!--$v0--></td></tr>" +
      "<tr><td>Ivysaur<!--$v0--></td></tr>" +
      "<!--$v0--></tbody></table>" +
      "<!--vynn:lazy:end:" + lazyID + "-->";
    const serverRows = Array.from(root.querySelectorAll("tr"));
    let initializerRuns = 0;
    let fallbackEvaluations = 0;

    const Page = $cmpnt(() => {
      $state("https://pokeapi.co/api/v2/pokemon/?offset=1100&limit=20");
      $state(() => "name");
      $state(() => "asc");
      const data = $store(() => {
        initializerRuns++;
        return Promise.resolve({ results: [{ id: 3, name: "Client fallback" }] });
      });

      return Await({
        get fallback() {
          fallbackEvaluations++;
          return $template<Element>("<span>Loading PokeDex...</span>")();
        },
        children: () => {
          const table = $template<HTMLTableElement>(
            "<table><tbody><!--$v0--></tbody></table>",
          )();
          const tbody = $child<HTMLTableSectionElement>(table);
          $insert(tbody, () => $for(
            () => data.results,
            item => {
              const row = $template<HTMLTableRowElement>(
                "<tr><td><!--$v0--></td></tr>",
              )();
              const cell = $child<HTMLTableCellElement>(row);
              $insert(cell, () => item.value.name, "0");
              return row;
            },
            item => item.id,
            true,
            false,
            true,
            true,
          ), "0");
          return table;
        },
      });
    });

    const Lazy = lazy(() => Promise.resolve({ default: Page }), undefined, moduleId);
    const preload = (Lazy as typeof Lazy & { preload: () => Promise<unknown> }).preload;
    await preload();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => Lazy({}), root);

    const hydratedRows = Array.from(root.querySelectorAll("tr"));
    expect(initializerRuns).toBe(0);
    expect(fallbackEvaluations).toBe(0);
    expect(hydratedRows).toHaveLength(2);
    expect(hydratedRows[0]).toBe(serverRows[0]);
    expect(hydratedRows[1]).toBe(serverRows[1]);
    expect(root.querySelector("span")).toBeNull();
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("reuses and synchronizes a server-rendered text node", () => {
    const root = document.createElement("div");
    const serverText = document.createTextNode("server text");
    root.append(serverText);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => $text("client text"), root);

    expect(root.firstChild).toBe(serverText);
    expect(serverText.data).toBe("client text");
    expect(warn).toHaveBeenCalledOnce();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("consumes SSR text separators without reporting hydration mismatches", () => {
    const root = document.createElement("div");
    root.innerHTML = "Server first<!--/-->Server second";
    const serverFirst = root.childNodes[0];
    const serverSecond = root.childNodes[2];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(
      () => ["Server first", "Server second"],
      root,
    );

    expect(root.childNodes).toHaveLength(2);
    expect(root.childNodes[0]).toBe(serverFirst);
    expect(root.childNodes[1]).toBe(serverSecond);
    expect(root.textContent).toBe("Server firstServer second");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("preserves server-rendered form values until client property bindings run", () => {
    const root = document.createElement("div");
    root.innerHTML = '<input type="text" value="First name">';
    const serverInput = root.firstElementChild as HTMLInputElement;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let input!: HTMLInputElement;

    const unmount = hydrateToDOM(() => {
      input = $template<HTMLInputElement>('<input type="text">')();
      $attr(input, "value", "Client name");
      return input;
    }, root);

    expect(input).toBe(serverInput);
    expect(input.value).toBe("Client name");
    expect(input.getAttribute("value")).toBe("Client name");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("reuses the server element tree and synchronizes nested static text", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main><span>server text</span></main>";
    const serverMain = root.firstElementChild!;
    const serverSpan = serverMain.firstElementChild!;
    const serverText = serverSpan.firstChild;

    const unmount = hydrateToDOM(() =>
      $staticTemplate('<main><span>client text</span></main>')(),
    root);

    expect(root.firstElementChild).toBe(serverMain);
    expect(serverMain.firstElementChild).toBe(serverSpan);
    expect(serverSpan.firstChild).toBe(serverText);
    expect(serverSpan.textContent).toBe("client text");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("synchronizes static template attributes on reused server elements", () => {
    const root = document.createElement("div");
    root.innerHTML = '<main class="server" title="old"><span>Content</span></main>';
    const serverMain = root.firstElementChild!;

    const unmount = hydrateToDOM(() =>
      $staticTemplate('<main class="client" title="new"><span>Content</span></main>')(),
    root);

    expect(root.firstElementChild).toBe(serverMain);
    expect(serverMain.getAttribute("class")).toBe("client");
    expect(serverMain.getAttribute("title")).toBe("new");

    unmount();
  });

  it("claims dynamic slot text and keeps it reactive", () => {
    const root = document.createElement("div");
    root.innerHTML = "<button>Save<!--$vlabel--></button>";
    const serverButton = root.firstElementChild!;
    const serverText = serverButton.firstChild;
    const label = $state("Save");
    let button!: Element;

    const unmount = hydrateToDOM(() => {
      button = $template<Element>("<button><!--$vlabel--></button>")();
      $insert(button, () => label.value, "label");
      return button;
    }, root);

    expect(root.firstElementChild).toBe(serverButton);
    expect(button).toBe(serverButton);
    expect(button.childNodes[1]).toBe(serverText);
    expect(button.textContent).toBe("Save");

    label.value = "Saving";
    expect(button.textContent).toBe("Saving");
    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("claims nested template elements rendered inside a dynamic slot", () => {
    const root = document.createElement("div");
    root.innerHTML = "<button><strong>Server label</strong><!--$v~slot--></button>";
    const serverButton = root.firstElementChild!;
    const serverStrong = serverButton.firstElementChild!;
    const serverText = serverStrong.firstChild;
    let button!: Element;

    const unmount = hydrateToDOM(() => {
      button = $template<Element>("<button><!--$v~slot--></button>")();
      $insert(
        button,
        () => $template<Element>("<strong>Client label</strong>")(),
        "slot",
      );
      return button;
    }, root);

    expect(button).toBe(serverButton);
    expect(button.firstElementChild).toBe(serverStrong);
    expect(serverStrong.firstChild).toBe(serverText);
    expect(serverStrong.textContent).toBe("Client label");

    unmount();
  });

  it("schedules onMount after the initial hydration pass", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main>SSR</main>";
    const main = root.firstElementChild!;
    const mounted = vi.fn();
    const frames: FrameRequestCallback[] = [];

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    function App() {
      onMount(() => {
        expect(root.contains(main)).toBe(true);
        mounted();
      });
      return $template<Element>("<main>SSR</main>")();
    }

    const unmount = hydrateToDOM(App, root);
    expect(mounted).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);

    frames.shift()!(0);
    expect(mounted).toHaveBeenCalledOnce();

    unmount();
  });



  it("restores the hydration cursor when a render attempt is rolled back", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>SSR</span><strong>Next</strong>";
    const serverSpan = root.firstElementChild!;
    const serverStrong = root.lastElementChild!;

    const session = createDOMRenderHost({ document });
    session.beginHydration(root);

    const spanTemplate = session.host.templates.createDynamic(
      "<span>SSR</span>",
      session.host.namespace.current(),
    );
    const strongTemplate = session.host.templates.createDynamic(
      "<strong>Next</strong>",
      session.host.namespace.current(),
    );

    const rollback = session.host.hydration!.beginAttempt();
    expect(spanTemplate()).toBe(serverSpan);
    rollback();

    // Retrying the same render attempt must claim the same SSR element rather
    // than skipping forward to its next sibling.
    expect(spanTemplate()).toBe(serverSpan);
    expect(strongTemplate()).toBe(serverStrong);

    session.finishHydration();
    session.dispose();
  });

  it("coordinates root, local lazy, and global hydration completion barriers", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:local--><button>Local</button><!--vynn:lazy:end:local-->" +
      "<!--vynn:lazy:start:other--><i>Other</i><!--vynn:lazy:end:other-->";

    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);
    let rootReady = 0;
    let localReady = 0;
    let allReady = 0;

    session.beginHydration(root);
    withRenderHost(owner, session.host, () => {
      session.host.lifecycle.afterHydration(() => rootReady++, "current");
      session.host.lifecycle.afterHydration(() => allReady++, "after");
      session.host.hydration!.withLazyRange("local", () => {
        session.host.lifecycle.afterHydration(() => localReady++, "current");
      });
    });

    // The unresolved sibling lazy range must survive root reconciliation.
    session.finishHydration();
    expect(root.innerHTML).toContain("vynn:lazy:start:other");
    expect(frames).toHaveLength(1);

    frames.shift()!(0);
    expect(rootReady).toBe(1);
    expect(localReady).toBe(1);
    expect(allReady).toBe(0);

    withRenderHost(owner, session.host, () => {
      session.host.hydration!.withLazyRange("other", () => {});
    });
    expect(frames).toHaveLength(1);

    frames.shift()!(0);
    expect(allReady).toBe(1);

    disposeOwner(owner);
    session.dispose();
  });

  it("drops queued hydration callbacks when their Owner is disposed", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main>SSR</main>";
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);
    const mounted = vi.fn();

    session.beginHydration(root);
    withRenderHost(owner, session.host, () => {
      session.host.lifecycle.afterHydration(mounted, "current");
    });
    session.finishHydration();

    disposeOwner(owner);
    frames.shift()!(0);

    expect(mounted).not.toHaveBeenCalled();
    session.dispose();
  });

  it("disposes a partially initialized Owner without deleting server DOM on failure", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>Server-rendered content</span>";
    const originalHTML = root.innerHTML;
    const cleanup = vi.fn();
    const failure = new Error("component initialization failed");

    expect(() => hydrateToDOM(() => {
      onDestroy(cleanup);
      throw failure;
    }, root)).toThrow(failure);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(root.innerHTML).toBe(originalHTML);
  });

  it("hydrates SVG roots while preserving SVG and foreignObject namespaces", () => {
    const root = document.createElement("div");
    root.innerHTML = '<svg><circle cx="2"></circle><foreignObject><div class="html-child"></div><svg><circle r="1"></circle></svg></foreignObject></svg>';
    const serverSVG = root.firstElementChild!;
    const unmount = hydrateToDOM(() => $template<Element>(
      '<svg><circle cx="3"></circle><foreignObject><div class="html-child"></div><svg><circle r="1"></circle></svg></foreignObject></svg>',
    )(), root);

    const svg = root.querySelector("svg")!;
    const circle = svg.querySelector("circle")!;
    const foreignObject = svg.querySelector("foreignObject")!;
    const htmlChild = foreignObject.querySelector(".html-child")!;
    const nestedSVG = foreignObject.querySelector("svg")!;

    expect(svg).toBe(serverSVG);
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(circle.getAttribute("cx")).toBe("3");
    expect(foreignObject.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(htmlChild.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    expect(nestedSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");

    unmount();
  });
  it("hydrates falsy async resource snapshots without rerunning initializers", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main>SSR</main>";
    (document.defaultView as (Window & { $AD?: Record<string, unknown> })).$AD = {
      "0.0.0": false,
      "0.0.1": 0,
      "0.0.2": "",
      "0.0.3": null,
    };

    let initializerRuns = 0;
    let values!: Array<{ value: unknown }>;
    const unmount = hydrateToDOM(() => {
      values = [
        $state(() => { initializerRuns++; return Promise.resolve(true); }),
        $state(() => { initializerRuns++; return Promise.resolve(1); }),
        $state(() => { initializerRuns++; return Promise.resolve("client"); }),
        $state(() => { initializerRuns++; return Promise.resolve("client"); }),
      ];
      return $staticTemplate("<main>SSR</main>")();
    }, root);

    expect(values.map(value => value.value)).toEqual([false, 0, "", null]);
    expect(initializerRuns).toBe(0);
    expect(Object.keys(
      (document.defaultView as (Window & { $AD?: Record<string, unknown> }) | null)?.$AD ?? {},
    )).toHaveLength(0);

    unmount();
  });

  it("claims server attributes that are owned by dynamic client bindings", () => {
    const root = document.createElement("div");
    root.innerHTML = '<a href="/server" data-status="server">Details</a>';
    const serverAnchor = root.querySelector("a")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => {
      const anchor = $template<HTMLAnchorElement>("<a>Details</a>")();
      $attr(anchor, "href", "/client");
      $attr(anchor, "data-status", "client");
      return anchor;
    }, root);

    expect(root.querySelector("a")).toBe(serverAnchor);
    expect(serverAnchor.getAttribute("href")).toBe("/client");
    expect(serverAnchor.getAttribute("data-status")).toBe("client");
    expect(warn).not.toHaveBeenCalled();

    unmount();
  });

  it("removes stale static attributes and children while reusing compatible nodes", () => {
    const root = document.createElement("div");
    root.innerHTML = '<main data-server-only="true"><span>Server label</span><aside>Stale child</aside></main>';
    const serverMain = root.firstElementChild!;
    const serverSpan = serverMain.firstElementChild!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() =>
      $staticTemplate("<main><span>Client label</span></main>")(),
    root);

    expect(root.firstElementChild).toBe(serverMain);
    expect(serverMain.firstElementChild).toBe(serverSpan);
    expect(serverMain.hasAttribute("data-server-only")).toBe(false);
    expect(serverMain.querySelector("aside")).toBeNull();
    expect(serverSpan.textContent).toBe("Client label");
    expect(warn).toHaveBeenCalled();

    unmount();
  });

  it("replaces incompatible nested server elements without retaining stale siblings", () => {
    const root = document.createElement("div");
    root.innerHTML = "<main><article>Server node</article></main>";
    const serverMain = root.firstElementChild!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() =>
      $staticTemplate("<main><section>Client node</section></main>")(),
    root);

    expect(root.firstElementChild).toBe(serverMain);
    expect(serverMain.firstElementChild?.localName).toBe("section");
    expect(serverMain.textContent).toBe("Client node");
    expect(serverMain.querySelector("article")).toBeNull();
    expect(warn).toHaveBeenCalled();
    const diagnostics = warn.mock.calls.map(call => String(call[0])).join("\n");
    expect(diagnostics).toContain("<section>");
    expect(diagnostics).toContain("<article>");
    expect(diagnostics).toContain("nth-of-type");

    unmount();
  });

  it("recognizes raw HTML SSR markers and preserves matching inner HTML nodes", () => {
    const root = document.createElement("div");
    root.innerHTML = '<main data-vynn-raw-html=""><strong>Server HTML</strong></main>';
    const serverMain = root.firstElementChild!;
    const serverStrong = serverMain.firstElementChild!;
    let main!: Element;

    const unmount = hydrateToDOM(() => {
      main = $template<Element>("<main></main>")();
      $attr(main, "html", "<strong>Server HTML</strong>");
      return main;
    }, root);

    expect(main).toBe(serverMain);
    expect(main.firstElementChild).toBe(serverStrong);
    expect(main.hasAttribute("data-vynn-raw-html")).toBe(false);

    unmount();
  });

  it("converts the empty-text SSR marker into a reusable Text node", () => {
    const root = document.createElement("div");
    root.innerHTML = "<!--$0-->";

    const unmount = hydrateToDOM(() => $text(""), root);

    expect(root.childNodes).toHaveLength(1);
    expect(root.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(root.firstChild?.nodeValue).toBe("");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates only the DOM inside a lazy marker range", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:route.0--><strong>Server label</strong>" +
      "<!--vynn:lazy:end:route.0--><footer>Root sibling</footer>";
    const serverStrong = root.querySelector("strong")!;
    const serverText = serverStrong.firstChild;
    const serverFooter = root.querySelector("footer")!;
    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);

    session.beginHydration(root);
    const rendered = withRenderHost(owner, session.host, () =>
      session.host.hydration!.withLazyRange("route.0", () =>
        session.host.resolveChildren(() =>
          $template<Element>("<strong>Client label</strong>")(),
        ),
      ),
    );

    expect(rendered).toEqual([serverStrong]);
    expect(root.querySelector("strong")).toBe(serverStrong);
    expect(serverStrong.firstChild).toBe(serverText);
    expect(serverStrong.textContent).toBe("Client label");
    expect(root.firstElementChild).toBe(serverStrong);
    expect(Array.from(root.children)).toEqual([serverStrong, serverFooter]);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    disposeOwner(owner);
    session.dispose();
  });

  it("hydrates lazy ranges that resolve after root hydration has finished", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:late--><button>Server label</button><!--vynn:lazy:end:late-->";
    const serverButton = root.querySelector("button")!;
    const serverText = serverButton.firstChild;
    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);

    session.beginHydration(root);
    session.finishHydration();

    const rendered = withRenderHost(owner, session.host, () =>
      session.host.hydration!.withLazyRange("late", () =>
        session.host.resolveChildren(() =>
          $template<Element>("<button>Client label</button>")(),
        ),
      ),
    );

    expect(rendered).toEqual([serverButton]);
    expect(root.querySelector("button")).toBe(serverButton);
    expect(serverButton.firstChild).toBe(serverText);
    expect(serverButton.textContent).toBe("Client label");
    expect(Array.from(root.children)).toEqual([serverButton]);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    disposeOwner(owner);
    session.dispose();
  });

  it("claims a lazy SSR range when the module resolves after root hydration", async () => {
    let finish!: (module: { default: () => Element }) => void;
    const modulePromise = new Promise<{ default: () => Element }>(resolve => {
      finish = resolve;
    });
    const moduleId = "src/pages/forms/page.tsx";
    const Lazy = lazy(() => modulePromise, undefined, moduleId);
    const serverRangeID = "module:" + encodeURIComponent(moduleId) + ":server.6";
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:" + serverRangeID + "--><button>Server label<!--$vlabel--></button>" +
      "<!--vynn:lazy:end:" + serverRangeID + "-->";
    const serverButton = root.querySelector("button")!;
    const serverText = serverButton.firstChild;
    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);

    session.beginHydration(root);

    expect(() => withRenderHost(owner, session.host, () =>
      withRenderAttempt(owner, () => Lazy()),
    )).toThrow(NotReadyError);

    // The unresolved lazy SSR range must survive root hydration cleanup.
    session.finishHydration();
    expect(root.querySelector("button")).toBe(serverButton);

    finish({
      default: () => {
        const button = $template<Element>("<button><!--$vlabel--></button>")();
        $insert(button, () => "Client label", "label");
        return button;
      },
    });
    await modulePromise;

    const rendered = withRenderHost(owner, session.host, () =>
      withRenderAttempt(owner, () => Lazy()),
    );

    expect(rendered).toEqual([serverButton]);
    expect(root.querySelector("button")).toBe(serverButton);
    expect(Array.from(serverButton.childNodes)).toContain(serverText);
    expect(serverButton.textContent).toBe("Client label");
    expect(root.childNodes).toHaveLength(1);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    disposeOwner(owner);
    session.dispose();
  });

  it("claims an unkeyed lazy SSR range when the owner-derived invocation ID differs", async () => {
    let finish!: (module: { default: () => Element }) => void;
    const modulePromise = new Promise<{ default: () => Element }>(resolve => {
      finish = resolve;
    });
    const Lazy = lazy(() => modulePromise);
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:server-owner-scope.6--><button>Server label<!--$vlabel--></button>" +
      "<!--vynn:lazy:end:server-owner-scope.6-->";
    const serverButton = root.querySelector("button")!;
    const serverText = serverButton.firstChild;
    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);

    session.beginHydration(root);

    expect(() => withRenderHost(owner, session.host, () =>
      withRenderAttempt(owner, () => Lazy()),
    )).toThrow(NotReadyError);

    // The SSR range must remain available after the root pass, even though
    // the browser's Owner-derived lazy ID does not match the server marker.
    session.finishHydration();
    expect(root.querySelector("button")).toBe(serverButton);

    finish({
      default: () => {
        const button = $template<Element>("<button><!--$vlabel--></button>")();
        $insert(button, () => "Client label", "label");
        return button;
      },
    });
    await modulePromise;

    const rendered = withRenderHost(owner, session.host, () =>
      withRenderAttempt(owner, () => Lazy()),
    );

    expect(rendered).toEqual([serverButton]);
    expect(root.querySelector("button")).toBe(serverButton);
    expect(Array.from(serverButton.childNodes)).toContain(serverText);
    expect(serverButton.textContent).toBe("Client label");
    expect(root.childNodes).toHaveLength(1);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    disposeOwner(owner);
    session.dispose();
  });

  it("preserves unresolved nested lazy ranges while hydrating their parent", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<!--vynn:lazy:start:outer--><p>Server outer</p>" +
      "<!--vynn:lazy:start:inner--><button>Server inner</button><!--vynn:lazy:end:inner-->" +
      "<footer>Outer after</footer><!--vynn:lazy:end:outer-->" +
      "<h1>Root sibling</h1>";
    const serverOuter = root.querySelector("p")!;
    const serverInner = root.querySelector("button")!;
    const rootSibling = root.querySelector("h1")!;
    const session = createDOMRenderHost({ document });
    const owner = createOwner(null);

    session.beginHydration(root);
    const outer = withRenderHost(owner, session.host, () =>
      session.host.hydration!.withLazyRange("outer", () =>
        session.host.resolveChildren(() =>
          $template<Element>("<p>Client outer</p>")(),
        ),
      ),
    );

    expect(outer).toEqual([serverOuter]);
    expect(serverOuter.textContent).toBe("Client outer");
    expect(root.querySelector("button")).toBe(serverInner);
    expect(root.querySelector("h1")).toBe(rootSibling);

    const inner = withRenderHost(owner, session.host, () =>
      session.host.hydration!.withLazyRange("inner", () =>
        session.host.resolveChildren(() =>
          $template<Element>("<button>Client inner</button>")(),
        ),
      ),
    );

    expect(inner).toEqual([serverInner]);
    expect(serverInner.textContent).toBe("Client inner");
    expect(Array.from(root.children)).toEqual([serverOuter, serverInner, rootSibling]);
    expect(root.innerHTML).not.toContain("vynn:lazy:");

    disposeOwner(owner);
    session.dispose();
  });

  it("hydrates an application root and leaves the static document shell untouched", () => {
    const documentRef = document.implementation.createHTMLDocument("SSR");
    documentRef.documentElement.innerHTML =
      '<head><title>Static title</title>' +
      '<meta name="description" content="Static description">' +
      '<link rel="icon" href="/static-icon.svg"></head>' +
      '<body><div id="application-root"><main>Server app</main></div></body>';

    const html = documentRef.documentElement;
    const head = documentRef.head;
    const body = documentRef.body;
    const title = head.querySelector("title")!;
    const titleNode = title.firstChild;
    const description = head.querySelector('meta[name="description"]')!;
    const icon = head.querySelector('link[rel="icon"]')!;
    const appRoot = body.querySelector("#application-root")!;

    const unmount = hydrateToDOM(
      () => $staticTemplate("<main>Client app</main>")(),
      appRoot,
      { document: documentRef },
    );

    expect(documentRef.documentElement).toBe(html);
    expect(documentRef.head).toBe(head);
    expect(documentRef.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(title.firstChild).toBe(titleNode);
    expect(title.textContent).toBe("Static title");
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(description.getAttribute("content")).toBe("Static description");
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(icon.getAttribute("href")).toBe("/static-icon.svg");
    expect(body.querySelector("#application-root")).toBe(appRoot);
    expect(appRoot.textContent).toBe("Client app");

    unmount();

    expect(documentRef.documentElement).toBe(html);
    expect(documentRef.head).toBe(head);
    expect(documentRef.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(title.textContent).toBe("Static title");
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(body.querySelector("#application-root")).toBe(appRoot);
    expect(appRoot.childNodes).toHaveLength(0);
  });


  it("hydrates the application directly inside body without reconciling the static head", () => {
    const documentRef = document.implementation.createHTMLDocument("SSR");
    documentRef.documentElement.innerHTML =
      '<head><title>Static title</title>' +
      '<meta name="description" content="Static description">' +
      '<link rel="icon" href="/static-icon.svg">' +
      '<script type="module" src="/client-entry.js"></script></head>' +
      "<body><main>Server application</main></body>";

    const html = documentRef.documentElement;
    const head = documentRef.head;
    const body = documentRef.body;
    const title = head.querySelector("title")!;
    const titleText = title.firstChild;
    const description = head.querySelector('meta[name="description"]')!;
    const icon = head.querySelector('link[rel="icon"]')!;
    const clientEntry = head.querySelector("script")!;
    const serverApp = body.querySelector("main")!;
    const serverText = serverApp.firstChild;

    const unmount = hydrateToDOM(
      () => $staticTemplate("<main>Client application</main>")(),
      body,
      { document: documentRef },
    );

    expect(documentRef.documentElement).toBe(html);
    expect(documentRef.head).toBe(head);
    expect(documentRef.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(title.firstChild).toBe(titleText);
    expect(title.textContent).toBe("Static title");
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(body.querySelector("main")).toBe(serverApp);
    expect(serverApp.firstChild).toBe(serverText);
    expect(serverApp.textContent).toBe("Client application");

    unmount();

    expect(documentRef.documentElement).toBe(html);
    expect(documentRef.head).toBe(head);
    expect(documentRef.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(body.childNodes).toHaveLength(0);
  });

});
