import { expect, test } from "@playwright/test";

type E2EDebug = {
  storeReads: Array<{ id: string | undefined; found: boolean }>;
  lazyIDs: Array<{ moduleId: string | undefined; lazyID: string }>;
  componentScopes: string[];
  renderInvocations: Array<{
    modulePrefix: string | undefined;
    occurrence: number;
    ownerScope: string;
    hasActiveAttempt: boolean;
    ownerMatchesAttempt: boolean;
  }>;
};

type WindowWithVynn = Window & {
  __vynnE2EDebug?: E2EDebug;
  __vynnSSRNodes?: {
    page: Element;
    rows: Element[];
  };
  __vynnPageMounted?: boolean;
  __vynnDetailsMounted?: boolean;
  __vynnCatalogInitializerRuns?: number;
  __vynnSSRResourceKeys?: string[];
  __vynnRemainingResourceKeys?: string[];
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
    await expect(page.locator('tr[data-pokemon="1"]')).toContainText("Bulbasaur");
    await expect(page.locator('tr[data-pokemon="2"]')).toContainText("Ivysaur");
    await expect(page.locator("#item-count")).toHaveText("2");
  } finally {
    await context.close();
  }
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

      const rows = Array.from(root.querySelectorAll("tr[data-pokemon]"));
      if (rows.length !== 2) return;

      const target = window as WindowWithVynn;
      target.__vynnSSRNodes = { page: root, rows };
      observer.disconnect();
    };

    const target = window as WindowWithVynn;
    target.__vynnE2EDebug = {
      storeReads: [],
      lazyIDs: [],
      componentScopes: [],
      renderInvocations: [],
    };
    let snapshot: Record<string, unknown> | undefined;
    Object.defineProperty(window, "$AD", {
      configurable: true,
      get: () => snapshot,
      set: value => {
        snapshot = value as Record<string, unknown>;
        target.__vynnSSRResourceKeys = snapshot && typeof snapshot === "object"
          ? Object.keys(snapshot)
          : [];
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
  await expect(page.locator("#selected-pokemon")).toHaveText("none");
  await expect(page.locator("tr[data-pokemon]")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => (window as WindowWithVynn).__vynnPageMounted))
    .toBe(true);

  const hydration = await page.evaluate(() => {
    const target = window as WindowWithVynn;
    const rows = Array.from(document.querySelectorAll("#pokedex-page tr[data-pokemon]"));

    return {
      rootPreserved: target.__vynnSSRNodes?.page === document.querySelector("#pokedex-page"),
      rowsPreserved:
        target.__vynnSSRNodes?.rows.length === 2 &&
        target.__vynnSSRNodes.rows[0] === rows[0] &&
        target.__vynnSSRNodes.rows[1] === rows[1],
      clientInitializerRuns: target.__vynnCatalogInitializerRuns ?? 0,
      ssrResourceKeys: target.__vynnSSRResourceKeys ?? [],
      remainingResourceKeys: Object.keys(target.$AD ?? {}),
      debug: target.__vynnE2EDebug,
      rows: rows.map(row => row.getAttribute("data-pokemon")),
    };
  });

  expect(hydration.rootPreserved).toBe(true);
  expect(hydration.rowsPreserved).toBe(true);
  expect(hydration.rows).toEqual(["1", "2"]);
  console.log("[Vynn E2E] Async store hydration:", JSON.stringify(hydration));

  await page.getByRole("button", { name: "Increment" }).click();
  await expect(page.locator("#click-count")).toHaveText("1");

  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.locator("#item-count")).toHaveText("3");
  await expect(page.locator('tr[data-pokemon="3"]')).toContainText("Venusaur");

  await page.getByRole("button", { name: "Reverse items" }).click();
  await expect.poll(() =>
    page.locator("tr[data-pokemon]").evaluateAll(rows =>
      rows.map(row => row.getAttribute("data-pokemon")),
    ),
  ).toEqual(["3", "2", "1"]);

  const keyedReconciliation = await page.evaluate(() => {
    const target = window as WindowWithVynn;
    const initialRows = target.__vynnSSRNodes?.rows ?? [];
    const currentRows = Array.from(document.querySelectorAll("tr[data-pokemon]"));

    return {
      retainedFirst: currentRows[2] === initialRows[0],
      retainedSecond: currentRows[1] === initialRows[1],
    };
  });
  expect(keyedReconciliation).toEqual({
    retainedFirst: true,
    retainedSecond: true,
  });

  await page.locator('[data-select-pokemon="2"]').click();
  await expect(page.locator("#selected-pokemon")).toHaveText("2");

  await page.getByRole("link", { name: "Details" }).click();
  await expect(page).toHaveURL(/\/details$/);
  await expect(page.locator("#details-page h1")).toHaveText("Pokémon details");
  await expect.poll(() =>
    page.evaluate(() => (window as WindowWithVynn).__vynnDetailsMounted),
  ).toBe(true);

  await page.getByRole("link", { name: "Back to Pokédex" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Full-stack PokeDex" })).toBeVisible();
  await expect(page.locator("tr[data-pokemon]")).toHaveCount(2);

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
  await expect(page.locator("tr[data-pokemon]")).toHaveCount(2);

  expect(diagnostics, diagnostics.join("\n")).toEqual([]);
});
