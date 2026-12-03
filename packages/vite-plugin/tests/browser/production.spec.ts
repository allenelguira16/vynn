import { expect, test, type Page } from "@playwright/test";

const pageErrors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", error => errors.push(error.message));
});

test.afterEach(async ({ page }) => {
  const errors = pageErrors.get(page) ?? [];
  expect(errors, errors.join("\n")).toEqual([]);
});

test("hydrates the production document and attaches browser interactions", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);

  await expect(
    page.getByRole("heading", { name: "Vynn browser fixture", exact: true }),
  ).toBeVisible();

  const count = page.getByTestId("count");
  await expect(count).toHaveText("0");

  await page.getByRole("button", { name: "Increment", exact: true }).click();
  await expect(count).toHaveText("1");

  await page.getByRole("button", { name: "Focus target", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Focus target" })).toBeFocused();
});

test("hydrates, updates, and disposes a Portal in the real DOM", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);

  const portalRoot = page.locator("#portal-root");
  const portalContent = portalRoot.getByRole("status");
  const count = page.getByTestId("count");

  await expect(portalContent).toBeVisible();

  await portalRoot.getByRole("button", { name: "Increment from portal" }).click();
  await expect(count).toHaveText("1");

  const togglePortal = page.getByRole("button", { name: "Toggle portal" });
  await togglePortal.click();
  await expect(portalContent).toHaveCount(0);

  await togglePortal.click();
  await expect(portalRoot.getByRole("status")).toBeVisible();
});
