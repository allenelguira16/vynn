import { expect, test } from "@playwright/test";

type WindowWithVynn = Window & {
  __vynnSSRNodes?: {
    page: Element;
    rows: Element[];
  };
  __vynnPageMounted?: boolean;
  __vynnDetailsMounted?: boolean;
  __vynnCatalogInitializerRuns?: number;
  __tablePokedexMounted?: boolean;
  __tablePokedexRefConnected?: boolean;
  __tablePokedexEffectRuns?: number;
  __tablePokedexDestroyed?: boolean;
  __pokedexInitializerRuns?: number;
  __pokedexFetchCalls?: number;
  __lastPokedexURL?: string;
  $AD?: Record<string, unknown>;
};

function collectBrowserDiagnostics(page: import("@playwright/test").Page): string[] {
  const diagnostics: string[] = [];

  page.on("console", message => {
    if (message.type() === "warning" || message.type() === "error") {
      diagnostics.push("[console." + message.type() + "] " + message.text());
    }
  });
  page.on("pageerror", error => {
    diagnostics.push("[pageerror] " + (error.stack ?? error.message));
  });

  return diagnostics;
}

test("SSR sends the complete route markup before client JavaScript runs", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });

  try {
    const page = await context.newPage();
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Vynn full-stack E2E");
    await expect(page.getByRole("heading", { name: "Full-stack PokeDex" })).toBeVisible();
    await expect(page.locator("#pokemon-list article").nth(0)).toContainText("Bulbasaur");
    await expect(page.locator("#pokemon-list article").nth(1)).toContainText("Ivysaur");
    await expect(page.locator("#item-count")).toHaveText("2");
  } finally {
    await context.close();
  }
});

test("a standalone PokeDex hydrates keyed <tr> components without a router", async ({ page }) => {
  const diagnostics = collectBrowserDiagnostics(page);

  await page.addInitScript(() => {
    const capture = () => {
      const root = document.querySelector("#table-pokedex-page");
      const rows = Array.from(document.querySelectorAll("#pokedex-table tbody tr"));
      if (!root || rows.length !== 3) return;

      (window as WindowWithVynn).__vynnSSRNodes = { page: root, rows };
      observer.disconnect();
    };

    let snapshot: Record<string, unknown> | undefined;
    Object.defineProperty(window, "$AD", {
      configurable: true,
      get: () => snapshot,
      set: value => { snapshot = value as Record<string, unknown>; },
    });

    const observer = new MutationObserver(capture);
    observer.observe(document, { childList: true, subtree: true });
    capture();
  });

  const response = await page.goto("/?e2e=pokedex-no-router", { waitUntil: "networkidle" });
  const responseBody = await response?.text();
  expect(response?.status(), responseBody).toBe(200);
  await expect(page.getByRole("heading", { name: "PokeDex List" })).toBeVisible();
  await expect(page.locator("#table-pokedex-page .break-all")).toHaveText("Hi First name");
  await expect(page.locator("#pokedex-table tbody tr")).toHaveCount(3);
  const hydration = await page.evaluate(() => {
    const target = window as WindowWithVynn;
    const root = document.querySelector("#table-pokedex-page");
    const rows = Array.from(document.querySelectorAll("#pokedex-table tbody tr"));

    return {
      rootPreserved: target.__vynnSSRNodes?.page === root,
      rowsPreserved:
        target.__vynnSSRNodes?.rows.length === 3 &&
        target.__vynnSSRNodes.rows.every((node, index) => node === rows[index]),
      rows: rows.map(row => Array.from(row.cells, cell => cell.textContent?.trim() ?? "")),
      clientInitializerRuns:
        (window as Window & { __pokedexInitializerRuns?: number }).__pokedexInitializerRuns ?? 0,
      remainingResourceKeys: Object.keys(target.$AD ?? {}),
    };
  });

  expect(hydration.rootPreserved).toBe(true);
  expect(hydration.rowsPreserved).toBe(true);
  expect(hydration.rows).toEqual([
    ["1", "Bulbasaur", "/pokemon/1"],
    ["2", "Ivysaur", "/pokemon/2"],
    ["3", "Venusaur", "/pokemon/3"],
  ]);
  expect(hydration.clientInitializerRuns).toBe(0);
  expect(hydration.remainingResourceKeys).toEqual([]);
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__tablePokedexMounted),
  ).toBe(true);
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__tablePokedexRefConnected),
  ).toBe(true);
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__tablePokedexEffectRuns ?? 0),
  ).toBeGreaterThan(0);

  const initialRows = await page.locator("#pokedex-table tbody tr").evaluateAll(rows => rows);
  await page.locator("#pokedex-table thead th").nth(1).click();

  await expect.poll(() =>
    page.locator("#pokedex-table tbody tr").evaluateAll(rows =>
      rows.map(row => row.cells[1]?.textContent?.trim()),
    ),
  ).toEqual(["Venusaur", "Ivysaur", "Bulbasaur"]);

  const sortedRows = await page.locator("#pokedex-table tbody tr").evaluateAll(rows => rows);
  expect(sortedRows).toEqual([initialRows[2], initialRows[1], initialRows[0]]);

  await page.locator("#pokedex-table tbody tr").nth(0).locator("td").nth(2).click();
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__lastPokedexURL),
  ).toBe("/pokemon/3");

  await page.locator("#next-page").click();
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__pokedexFetchCalls ?? 0),
  ).toBe(1);

  expect(diagnostics, diagnostics.join("\\n")).toEqual([]);
});

test("the browser hydrates lazy file routes and keyed component rows without replacing SSR DOM", async ({
  page,
}) => {
  const diagnostics = collectBrowserDiagnostics(page);

  // Capture the actual server-rendered nodes before deferred module scripts
  // execute. The same DOM objects must be claimed by hydrateToDom().
  await page.addInitScript(() => {
    const capture = () => {
      const root = document.querySelector("#pokedex-page");
      if (!root) return;

      const rows = Array.from(root.querySelectorAll("section#pokemon-list article"));
      if (rows.length !== 2) return;

      const target = window as WindowWithVynn;
      target.__vynnSSRNodes = { page: root, rows };
      observer.disconnect();
    };

    let snapshot: Record<string, unknown> | undefined;
    Object.defineProperty(window, "$AD", {
      configurable: true,
      get: () => snapshot,
      set: value => {
        snapshot = value as Record<string, unknown>;
      },
    });

    const observer = new MutationObserver(capture);
    observer.observe(document, { childList: true, subtree: true });
    capture();
  });

  const response = await page.goto("/", { waitUntil: "networkidle" });
  expect(response?.status()).toBe(200);

  await expect(page).toHaveTitle("Vynn full-stack E2E");
  await expect(page.getByRole("heading", { name: "Full-stack PokeDex" })).toBeVisible();
  await expect(page.locator("#click-count")).toHaveText("0");
  await expect(page.locator("#item-count")).toHaveText("2");
  await expect(page.locator("#pokemon-list article")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => (window as WindowWithVynn).__vynnPageMounted))
    .toBe(true);

  const hydration = await page.evaluate(() => {
    const target = window as WindowWithVynn;
    const rows = Array.from(document.querySelectorAll("#pokemon-list article"));

    return {
      rootPreserved: target.__vynnSSRNodes?.page === document.querySelector("#pokedex-page"),
      rowsPreserved:
        target.__vynnSSRNodes?.rows.length === 2 &&
        target.__vynnSSRNodes.rows[0] === rows[0] &&
        target.__vynnSSRNodes.rows[1] === rows[1],
      clientInitializerRuns: target.__vynnCatalogInitializerRuns ?? 0,
      remainingResourceKeys: Object.keys(target.$AD ?? {}),
      rows: rows.map(row =>
        Array.from(row.children, cell => cell.textContent ?? "").join("|"),
      ),
    };
  });

  expect(hydration.rootPreserved).toBe(true);
  expect(hydration.rowsPreserved).toBe(true);
  expect(hydration.rows).toEqual([
    "1|Bulbasaur|/pokemon/1",
    "2|Ivysaur|/pokemon/2",
  ]);
  expect(hydration.clientInitializerRuns).toBe(0);
  expect(hydration.remainingResourceKeys).toEqual([]);

  await page.getByRole("button", { name: "Increment" }).click();
  await expect(page.locator("#click-count")).toHaveText("1");

  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.locator("#item-count")).toHaveText("3");
  await expect(page.locator("#pokemon-list article").nth(2)).toContainText("Venusaur");

  await page.getByRole("button", { name: "Reverse items" }).click();
  await expect.poll(() =>
    page.locator("#pokemon-list article").evaluateAll(rows =>
      rows.map(row => row.children[1]?.textContent),
    ),
  ).toEqual(["Venusaur", "Ivysaur", "Bulbasaur"]);

  const keyedReconciliation = await page.evaluate(() => {
    const target = window as WindowWithVynn;
    const initialRows = target.__vynnSSRNodes?.rows ?? [];
    const currentRows = Array.from(document.querySelectorAll("#pokemon-list article"));

    return {
      retainedFirst: currentRows[2] === initialRows[0],
      retainedSecond: currentRows[1] === initialRows[1],
    };
  });
  expect(keyedReconciliation).toEqual({
    retainedFirst: true,
    retainedSecond: true,
  });

  await page.getByRole("link", { name: "Details" }).click();
  await expect(page).toHaveURL(/\/details$/);
  await expect(page.locator("#details-page h1")).toHaveText("Pokémon details");
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__vynnDetailsMounted),
  ).toBe(true);

  await page.getByRole("link", { name: "Back to Pokédex" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Full-stack PokeDex" })).toBeVisible();
  await expect(page.locator("#pokemon-list article")).toHaveCount(2);

  expect(diagnostics, diagnostics.join("\n")).toEqual([]);
});

test("a direct deep link is server-rendered and hydrates its lazy page", async ({ page }) => {
  const diagnostics = collectBrowserDiagnostics(page);
  const response = await page.goto("/details", { waitUntil: "networkidle" });

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Vynn full-stack E2E");
  await expect(page.locator("#details-page h1")).toHaveText("Pokémon details");
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__vynnDetailsMounted),
  ).toBe(true);

  await page.getByRole("link", { name: "Back to Pokédex" }).click();
  await expect(page.locator("#pokedex-page h1")).toHaveText("Full-stack PokeDex");
  await expect(page.locator("#pokemon-list article")).toHaveCount(2);

  expect(diagnostics, diagnostics.join("\n")).toEqual([]);
});
