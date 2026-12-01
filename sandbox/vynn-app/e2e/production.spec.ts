import { expect, test, type Page } from "@playwright/test";

const errorsByPage = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  errorsByPage.set(page, errors);

  page.on("pageerror", (error) => {
    errors.push("pageerror: " + error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push("console: " + message.text());
    }
  });
});

test.afterEach(async ({ page }) => {
  const errors = errorsByPage.get(page) ?? [];
  expect(errors, errors.join("\n")).toEqual([]);
});

test("serves streamed SSR and hydrates interactive state", async ({ page, request }) => {
  const response = await request.get("/", {
    headers: {
      "x-e2e-nonce": "phase7-nonce",
    },
  });

  expect(response.status()).toBe(200);

  const html = await response.text();
  expect(html).toContain("Vynn production E2E");
  expect(html).toContain("Loading deterministic content...");
  expect(html).toContain("streamed: ready");
  expect(html).toContain("data-patch");
  expect(html).toContain('nonce="phase7-nonce"');

  await page.goto("/", { waitUntil: "load" });
  await expect(page.getByTestId("streamed-content")).toHaveText("streamed: ready");
  await expect(page.getByTestId("counter-value")).toHaveText("0");
  await page.getByTestId("increment").click();
  await expect(page.getByTestId("counter-value")).toHaveText("1");
});

test("isolates response metadata and script nonces across concurrent requests", async ({ request }) => {
  const [firstMetadata, secondMetadata, firstSsr, secondSsr] = await Promise.all([
    request.get("/__e2e/metadata?id=first"),
    request.get("/__e2e/metadata?id=second"),
    request.get("/", { headers: { "x-e2e-nonce": "nonce-first" } }),
    request.get("/", { headers: { "x-e2e-nonce": "nonce-second" } }),
  ]);

  expect(firstMetadata.status()).toBe(201);
  expect(secondMetadata.status()).toBe(201);

  const firstHeaders = firstMetadata.headers();
  const secondHeaders = secondMetadata.headers();
  expect(firstHeaders["x-e2e-request-id"]).toBe("first");
  expect(secondHeaders["x-e2e-request-id"]).toBe("second");
  expect(firstHeaders["set-cookie"]).toContain("phase7-request=first");
  expect(firstHeaders["set-cookie"]).not.toContain("phase7-request=second");
  expect(secondHeaders["set-cookie"]).toContain("phase7-request=second");
  expect(secondHeaders["set-cookie"]).not.toContain("phase7-request=first");

  const [firstHtml, secondHtml] = await Promise.all([firstSsr.text(), secondSsr.text()]);
  expect(firstHtml).toContain('nonce="nonce-first"');
  expect(firstHtml).not.toContain('nonce="nonce-second"');
  expect(secondHtml).toContain('nonce="nonce-second"');
  expect(secondHtml).not.toContain('nonce="nonce-first"');
});

test("navigates dynamic routes and restores browser history", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("open-params").click();

  await expect(page).toHaveURL(/\/params\/42\?source=e2e$/);
  await expect(page.getByTestId("route-id")).toHaveText("42");
  await expect(page.getByTestId("route-source")).toHaveText("e2e");

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("home-heading")).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/params\/42\?source=e2e$/);
  await expect(page.getByTestId("route-id")).toHaveText("42");
});

test("invokes server functions and isolates concurrent request context", async ({ page }) => {
  await page.goto("/");

  await page.getByTestId("invoke-server-function").click();
  await expect(page.getByTestId("single-result")).toHaveText("single:single");

  await page.getByTestId("invoke-concurrent").click();
  await expect(page.getByTestId("concurrent-result")).toHaveText(
    "slow:slow|fast:fast",
  );
});

test("returns a server-rendered 404 for an unknown route", async ({ request }) => {
  const response = await request.get("/missing-e2e-route");

  expect(response.status()).toBe(404);
  expect(await response.text()).toContain("Page not found");
});

test("propagates a real client disconnect to the Node request signal", async (
  { page, request },
  testInfo,
) => {
  test.skip(testInfo.project.name !== "node-adapter", "The Node host exercises the Node adapter.");

  await page.goto("/");
  const requestId = "phase7-disconnect";

  await page.evaluate(async (id) => {
    const controller = new AbortController();
    const response = await fetch("/__e2e/abort?id=" + encodeURIComponent(id), {
      signal: controller.signal,
    });
    const reader = response.body?.getReader();

    await reader?.read();
    controller.abort();
    await reader?.read().catch(() => undefined);
  }, requestId);

  await expect
    .poll(async () => {
      const response = await request.get("/__e2e/abort-status");
      const ids = (await response.json()) as string[];
      return ids.includes(requestId);
    })
    .toBe(true);
});
