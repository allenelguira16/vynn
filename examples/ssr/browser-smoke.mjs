import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const playwrightDirectory = process.env.PLAYWRIGHT_DIR;
if (!playwrightDirectory) {
  throw new Error("[SSR browser smoke] PLAYWRIGHT_DIR must point to the installed Playwright package.");
}

const { chromium } = createRequire(import.meta.url)(playwrightDirectory);
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const server = spawn(
  command,
  [
    "--filter",
    "./examples",
    "exec",
    "vite",
    "--config",
    "ssr/vite.config.ts",
    "--host",
    "127.0.0.1"
  ],
  {
    cwd: repositoryRoot,
    stdio: "inherit",
    detached: process.platform !== "win32",
    shell: process.platform === "win32"
  }
);

let serverExit;
server.once("exit", (code, signal) => {
  serverExit = { code, signal };
});

let browser;

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (serverExit) {
      throw new Error("[SSR browser smoke] Vite exited early: " + JSON.stringify(serverExit));
    }

    try {
      const response = await fetch(url, { headers: { accept: "text/html" } });
      if (response.ok) return response;
    } catch {
      // Vite is still starting.
    }

    await delay(250);
  }

  throw new Error("[SSR browser smoke] Vite did not become ready in time.");
}

async function stopServer() {
  if (server.exitCode !== null || server.signalCode !== null || !server.pid) return;

  try {
    if (process.platform === "win32") server.kill("SIGTERM");
    else process.kill(-server.pid, "SIGTERM");
  } catch {
    // The process may have exited between the state check and signal.
  }

  await Promise.race([
    new Promise(resolveExit => server.once("exit", resolveExit)),
    delay(3_000)
  ]);

  if (server.exitCode === null && server.signalCode === null) {
    try {
      if (process.platform === "win32") server.kill("SIGKILL");
      else process.kill(-server.pid, "SIGKILL");
    } catch {
      // Nothing remains to terminate.
    }
  }
}

const htmlHeaders = { headers: { accept: "text/html" } };

try {
  const baseUrl = "http://127.0.0.1:3000";
  const response = await waitForServer(baseUrl);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /data-vynn-async-bootstrap/, "the stream patch observer must run before the shell");
  assert.ok(html.indexOf("data-vynn-async-bootstrap") < html.indexOf("<!--vynn-root-->"));
  assert.match(html, /<!--vynn-root-->/, "the response should contain the SSR root marker");
  assert.ok(
    html.includes('src="/src/entry-client.tsx"'),
    "the document should load the explicit client hydration entry"
  );
  assert.match(html, /HTML first\. JavaScript after\./);
  assert.match(html, /Count: -/, "the outer Await fallback must be present in server HTML");
  assert.match(html, /Count2: -/, "the nested Await fallback must be present in server HTML");
  assert.match(html, /href="\/about"/, "the server should render router links into the shell");

  const aboutResponse = await fetch(baseUrl + "/about", htmlHeaders);
  const aboutHtml = await aboutResponse.text();
  assert.equal(aboutResponse.status, 200, "the lazy About route should SSR on a deep link");
  assert.match(aboutHtml, /About the VRE2 router/);
  assert.match(aboutHtml, /<!--vynn:lazy:/, "the lazy page should render its SSR range markers");

  const userResponse = await fetch(baseUrl + "/users/42?tab=activity", htmlHeaders);
  const userHtml = await userResponse.text();
  assert.equal(userResponse.status, 200, "the dynamic user route should SSR on a deep link");
  assert.match(userHtml, /User profile/);
  assert.match(userHtml, /42/, "the dynamic route parameter should be available during SSR");
  assert.match(userHtml, /activity/, "the query value should be available during SSR");

  const redirectResponse = await fetch(baseUrl + "/users/0", {
    ...htmlHeaders,
    redirect: "manual"
  });
  const redirectBody = await redirectResponse.clone().text();
  assert.equal(
    redirectResponse.status,
    302,
    "the route guard should produce an SSR redirect; location=" +
      redirectResponse.headers.get("location") +
      "; body=" + redirectBody.slice(0, 1_000)
  );
  assert.equal(redirectResponse.headers.get("location"), "/about");

  const notFoundResponse = await fetch(baseUrl + "/missing", htmlHeaders);
  const notFoundHtml = await notFoundResponse.text();
  assert.equal(notFoundResponse.status, 404, "unmatched routes should set the SSR response status");
  assert.match(notFoundHtml, /Page not found/);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  const pageConsoleErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" || message.type() === "warning") {
      pageConsoleErrors.push(message.type() + ": " + message.text());
    }
  });
  await page.addInitScript(() => {
    const snapshots = [];
    window.__vynnCountSnapshots = snapshots;
    let observed = null;
    const attach = () => {
      const node = document.querySelector("#count");
      if (!node || node === observed) return;
      observed = node;
      snapshots.push(node.textContent?.trim() ?? "");
      new MutationObserver(() => snapshots.push(node.textContent?.trim() ?? ""))
        .observe(node, { childList: true, subtree: true, characterData: true });
    };
    new MutationObserver(attach).observe(document, { childList: true, subtree: true });
  });

  const pageResponse = await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 30_000 });
  assert.equal(pageResponse?.status(), 200);

  try {
    await page.waitForFunction(
      () => document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 0Count2: 2",
      null,
      { timeout: 15_000 }
    );
  } catch (error) {
    const diagnostics = await page.evaluate(initialServerHtml => ({
      url: location.href,
      title: document.title,
      bodyText: document.body.innerText.slice(0, 2_000),
      appHtml: document.querySelector("#app")?.innerHTML.slice(0, 8_000) ?? null,
      initialServerHtml,
      countText: document.querySelector("#count")?.textContent ?? null,
      countHtml: document.querySelector("#count")?.innerHTML ?? null,
      snapshots: window.__vynnCountSnapshots ?? []
    }), html.slice(
      html.indexOf("<!--vynn-root-->"),
      html.indexOf("<!--/vynn-root-->") + 16
    ).slice(0, 8_000));
    console.log("[SSR browser smoke] initial hydration diagnostics", JSON.stringify({
      ...diagnostics,
      pageErrors,
      pageConsoleErrors
    }));
    throw error;
  }
  assert.equal(await page.locator(".page-shell").count(), 1, "hydration must preserve the shared route layout");
  assert.ok(
    (await page.locator("#route-content").textContent()).includes("HTML first. JavaScript after."),
    "hydration must preserve the SSR home route content"
  );
  const snapshots = await page.evaluate(() => window.__vynnCountSnapshots ?? []);
  const normalizedSnapshots = snapshots.map(value => value.replace(/\s+/g, " ").trim());
  assert.ok(
    normalizedSnapshots.includes("Count: 0Count2: -"),
    "the outer patch must become visible while the nested Await is still pending"
  );
  assert.equal(
    snapshots.some(value =>
      /Count:\s*$/.test(value) ||
      /Count2:\s*$/.test(value)
    ),
    false,
    "Nested Await hydration must not expose an empty dynamic child"
  );

  await page.locator("#increment").click();
  await page.waitForFunction(
    () => document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 1Count2: 2",
    null,
    { timeout: 15_000 }
  );

  await page.locator("#refresh").click();
  try {
    await page.waitForFunction(
      () => document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 0Count2: 2",
      null,
      { timeout: 15_000 }
    );
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      text: document.querySelector("#count")?.textContent ?? null,
      html: document.querySelector("#count")?.innerHTML ?? null,
      snapshots: window.__vynnCountSnapshots ?? []
    }));
    console.log("[SSR browser smoke] refresh diagnostics", JSON.stringify({
      ...diagnostics,
      pageErrors,
      pageConsoleErrors
    }));
    throw error;
  }

  // Client navigation should load the About route lazily without a document reload.
  await page.locator('.route-nav a[href="/about"]').click();
  try {
    await page.waitForFunction(
      () => document.querySelector("#route-heading")?.textContent?.trim() === "About the VRE2 router",
      null,
      { timeout: 15_000 }
    );
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      url: location.href,
      bodyText: document.body.innerText.slice(0, 2_000),
      appHtml: document.querySelector("#app")?.innerHTML.slice(0, 8_000) ?? null,
      routeHtml: document.querySelector("#route-content")?.innerHTML.slice(0, 8_000) ?? null,
      heading: document.querySelector("#route-heading")?.textContent ?? null,
      links: Array.from(document.querySelectorAll(".route-nav a")).map(link => ({
        href: link.getAttribute("href"),
        ariaCurrent: link.getAttribute("aria-current"),
        className: link.className
      }))
    }));
    console.log("[SSR browser smoke] About navigation diagnostics", JSON.stringify({
      ...diagnostics,
      pageErrors,
      pageConsoleErrors
    }));
    throw error;
  }
  assert.equal(await page.locator(".page-shell").count(), 1, "client navigation must retain the shared layout");
  assert.ok(
    (await page.locator("#route-content").textContent()).includes("About the VRE2 router"),
    "the destination content must render inside the existing route outlet"
  );

  await page.locator("#call-about-server-function").click();
  await page.waitForFunction(
    () => document.querySelector("#about-server-function-result")?.textContent?.trim() ===
      "Saved from the lazy route: hello from the lazy route",
    null,
    { timeout: 15_000 }
  );

  // Dynamic parameters and search values must update inside the router outlet.
  await page.locator('.route-nav a[href="/users/42?tab=activity"]').click();
  await page.waitForFunction(
    () => document.querySelector("#user-id")?.textContent?.trim() === "42" &&
      document.querySelector("#user-tab")?.textContent?.includes("activity"),
    null,
    { timeout: 15_000 }
  );

  await page.locator('.route-nav a[href="/search?q=router"]').click();
  await page.waitForFunction(
    () => document.querySelector("#search-query")?.textContent?.trim() === "router",
    null,
    { timeout: 15_000 }
  );

  // Search -> user is a route change, so the destination guard redirects to About.
  await page.locator('a[href="/users/0"]').click();
  await page.waitForFunction(
    () => document.querySelector("#route-heading")?.textContent?.trim() === "About the VRE2 router",
    null,
    { timeout: 15_000 }
  );

  // Return home to verify state and server-function RPC still work after navigation.
  await page.locator('.route-nav a[href="/"]').click();
  await page.waitForFunction(
    () => document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 0Count2: 2",
    null,
    { timeout: 15_000 }
  );

  // Browser history traversal must restore both the URL and the committed route tree.
  await page.locator('.route-nav a[href="/about"]').click();
  await page.waitForFunction(
    () => location.pathname === "/about" &&
      document.querySelector("#route-heading")?.textContent?.trim() === "About the VRE2 router",
    null,
    { timeout: 15_000 }
  );

  await page.locator('.route-nav a[href="/users/42?tab=activity"]').click();
  await page.waitForFunction(
    () => location.pathname === "/users/42" &&
      document.querySelector("#user-id")?.textContent?.trim() === "42" &&
      document.querySelector("#user-tab")?.textContent?.includes("activity"),
    null,
    { timeout: 15_000 }
  );

  await page.evaluate(() => window.history.back());
  await page.waitForFunction(
    () => location.pathname === "/about" &&
      document.querySelector("#route-heading")?.textContent?.trim() === "About the VRE2 router",
    null,
    { timeout: 15_000 }
  );

  await page.evaluate(() => window.history.back());
  await page.waitForFunction(
    () => location.pathname === "/" &&
      document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 0Count2: 2",
    null,
    { timeout: 15_000 }
  );

  await page.evaluate(() => window.history.forward());
  await page.waitForFunction(
    () => location.pathname === "/about" &&
      document.querySelector("#route-heading")?.textContent?.trim() === "About the VRE2 router",
    null,
    { timeout: 15_000 }
  );

  await page.evaluate(() => window.history.forward());
  await page.waitForFunction(
    () => location.pathname === "/users/42" &&
      document.querySelector("#user-id")?.textContent?.trim() === "42" &&
      document.querySelector("#user-tab")?.textContent?.includes("activity"),
    null,
    { timeout: 15_000 }
  );
  assert.equal(
    await page.locator(".page-shell").count(),
    1,
    "back/forward traversal must preserve the shared layout without reloading"
  );

  // Return home so the server-function smoke still runs in the home route.
  await page.locator('.route-nav a[href="/"]').click();
  await page.waitForFunction(
    () => document.querySelector("#count")?.textContent?.replace(/\s+/g, " ").trim() === "Count: 0Count2: 2",
    null,
    { timeout: 15_000 }
  );

  await page.locator("#call-server-function").click();
  await page.waitForFunction(
    () => document.querySelector("#server-function-result")?.textContent?.trim() ===
      "Saved on the server: hello from VRE2",
    null,
    { timeout: 15_000 }
  );

  assert.deepEqual(pageErrors, [], "the hydrated router application should not emit browser errors");
  console.log("[SSR browser smoke] Streaming SSR, deep links, router navigation, lazy routes, guards, hydration, and server functions passed.");
} finally {
  await browser?.close();
  await stopServer();
}
