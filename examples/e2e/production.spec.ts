import { expect, test, type Page } from "@playwright/test";
import fixture from "./fixtures/pokemon-data.json" with { type: "json" };

const pageErrors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
});

test.afterEach(async ({ page }) => {
  const errors = pageErrors.get(page) ?? [];
  expect(errors, errors.join("\n")).toEqual([]);
});

test.describe("Todo production build", () => {
  test.use({ baseURL: "http://127.0.0.1:4173" });

  test("hydrates, updates reactive state, and handles form and list interactions", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await expect(
      page.getByRole("heading", { name: "Todo", exact: true }),
    ).toBeVisible();

    const tasks = page.getByRole("list", { name: "Tasks" });
    await expect(tasks.getByRole("listitem")).toHaveCount(2);

    const taskName = "Verify production browser hydration";
    await page.getByRole("textbox", { name: "New task" }).fill(taskName);
    await page.getByRole("button", { name: "Add task" }).click();

    const newTask = tasks.getByRole("listitem").filter({ hasText: taskName });
    await expect(newTask).toBeVisible();
    await expect(page.getByText("2 tasks left")).toBeVisible();

    await newTask.getByRole("checkbox").check();
    await expect(page.getByText("1 task left")).toBeVisible();

    await page.getByRole("button", { name: "Completed", exact: true }).click();
    await expect(tasks.getByRole("listitem")).toHaveCount(2);

    await page.getByRole("button", { name: "Clear completed" }).click();
    await expect(page.getByText("Nothing here yet")).toBeVisible();

    await page.getByRole("button", { name: "Active", exact: true }).click();
    await expect(tasks.getByRole("listitem")).toHaveCount(1);
    await expect(tasks.getByText("Review the Vynn examples")).toBeVisible();
  });
});

test.describe("Notes production build", () => {
  test.use({ baseURL: "http://127.0.0.1:4174" });

  test("hydrates context state and supports CRUD, dynamic routes, and browser history", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await expect(
      page.getByRole("heading", { name: "Your notes, in one place" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Add note" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await page.locator("#new-note-title").fill("Browser verification note");
    await page
      .locator("#new-note-description")
      .fill("Created through the production browser test.");
    await dialog.getByRole("button", { name: "Create note" }).click();

    await expect(page).toHaveURL(/\/3\?type=all$/);
    await expect(page.locator("#note-title")).toHaveValue(
      "Browser verification note",
    );

    await page
      .locator("#note-title")
      .fill("Updated browser verification note");
    await page
      .locator("#note-description")
      .fill("Edited after client-side navigation.");
    await page.getByRole("button", { name: "Save changes" }).click();

    await page.getByRole("button", { name: "Back to list" }).click();
    await expect(page).toHaveURL(/\/\?type=all$/);

    const updatedNote = page.getByRole("link", {
      name: /Updated browser verification note/,
    });
    await expect(updatedNote).toBeVisible();
    await updatedNote.click();

    await expect(page).toHaveURL(/\/3\?type=all$/);
    await page.getByRole("button", { name: "Pin", exact: true }).click();
    await expect(page.getByText("Pinned note")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/\?type=all$/);
    await expect(
      page.getByRole("link", { name: /Updated browser verification note/ }),
    ).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/3\?type=all$/);
    await expect(page.getByText("Pinned note")).toBeVisible();
  });
});

test.describe("Pokédex production build", () => {
  test.use({ baseURL: "http://127.0.0.1:4175" });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/v2/pokemon/**", async (route) => {
      const url = new URL(route.request().url());

      if (url.pathname === "/api/v2/pokemon/") {
        await route.fulfill({ json: fixture.catalog });
        return;
      }

      const match = url.pathname.match(/^\/api\/v2\/pokemon\/(\d+)\/$/);
      const pokemon = match ? fixture.details[match[1] as keyof typeof fixture.details] : null;

      if (pokemon) {
        await route.fulfill({ json: pokemon });
        return;
      }

      await route.fulfill({ status: 404, body: "Not found" });
    });

    await page.route(
      "https://raw.githubusercontent.com/PokeAPI/sprites/**",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
        }),
    );
  });

  test("hydrates async catalog state and filters favorites and search results", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await expect(
      page.getByRole("heading", { name: "Pokémon", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View bulbasaur details" }),
    ).toBeVisible();

    const favoriteButton = page.getByRole("button", {
      name: "Add bulbasaur to favorites",
    });
    await favoriteButton.click();
    await expect(
      page.getByRole("button", { name: "Remove bulbasaur to favorites" }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Favorites (1)" }).click();
    await expect(
      page.getByRole("heading", { name: "Your favorites", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View ivysaur details" }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Favorites (1)" }).click();
    await page
      .getByRole("searchbox", {
        name: "Search Pokémon by name or Pokédex number",
      })
      .fill("charmander");

    await expect(
      page.getByRole("button", { name: "View charmander details" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View bulbasaur details" }),
    ).toHaveCount(0);
  });

  test("loads the lazy detail module in a Portal and recovers from an async error", async ({
    page,
  }) => {
    let detailAttempts = 0;

    await page.route("**/api/v2/pokemon/1/", async (route) => {
      detailAttempts += 1;

      if (detailAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary test failure" }),
        });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 350));
      await route.fulfill({ json: fixture.details["1"] });
    });

    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await page
      .getByRole("button", { name: "View bulbasaur details" })
      .click();

    const errorFallback = page.getByRole("alert");
    await expect(
      errorFallback.getByRole("heading", {
        name: "Could not load this Pokémon.",
      }),
    ).toBeVisible();

    await errorFallback.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("dialog", { name: "Loading Pokémon details" }),
    ).toBeVisible();

    const portal = page.locator("#pokedex-portal-root");
    const detailsDialog = portal.getByRole("dialog", {
      name: "Pokémon details",
    });

    await expect(detailsDialog).toBeVisible();
    await expect(
      detailsDialog.getByRole("heading", { name: "bulbasaur" }),
    ).toBeVisible();
    await expect(detailsDialog.getByText("overgrow")).toBeVisible();
    expect(detailAttempts).toBe(2);

    await detailsDialog.getByRole("button", { name: "Close details" }).click();
    await expect(detailsDialog).toHaveCount(0);
  });
});
