import { expect, test } from "@playwright/test";

test("serves base-prefixed assets and invokes the base-prefixed server-function endpoint", async ({
  page,
}) => {
  const assetPaths: string[] = [];
  const serverFunctionPaths: string[] = [];

  page.on("request", (request) => {
    const url = new URL(request.url());

    if (url.pathname.includes("/assets/")) {
      assetPaths.push(url.pathname);
    }

    if (url.pathname.includes("__vynn/server-function")) {
      serverFunctionPaths.push(url.pathname);
    }
  });

  await page.goto("./");
  await expect(page.getByTestId("home-heading")).toBeVisible();
  expect(assetPaths.length).toBeGreaterThan(0);
  expect(assetPaths.every((path) => path.startsWith("/e2e/assets/"))).toBe(true);

  await page.getByTestId("invoke-server-function").click();
  await expect(page.getByTestId("single-result")).toHaveText("single:single");
  await expect
    .poll(() => serverFunctionPaths.length)
    .toBeGreaterThan(0);
  expect(serverFunctionPaths).toContain("/e2e/__vynn/server-function");
});
