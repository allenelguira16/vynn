import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { spawn } from "node:child_process";

import { preview } from "vite";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = resolve(packageRoot, "tests/fixtures/production-preview");
const configFile = resolve(fixtureRoot, "vite.config.ts");
const host = "127.0.0.1";
const port = Number(process.env.VYNN_PREVIEW_PORT ?? 4173);

assert.ok(
  Number.isInteger(port) && port > 0 && port <= 65535,
  "VYNN_PREVIEW_PORT must be a valid TCP port.",
);

const previewUrl = new URL("http://" + host + ":" + port);
let previewServer;

const delay = (milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

async function buildFixture() {
  await new Promise((resolveBuild, rejectBuild) => {
    const child = spawn(
      "pnpm",
      ["exec", "vite", "build", fixtureRoot, "--config", configFile],
      {
        cwd: packageRoot,
        stdio: "inherit",
      },
    );

    child.once("error", rejectBuild);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolveBuild();
      } else {
        rejectBuild(
          new Error(
            "The production fixture build failed (code: " + code + ", signal: " + signal + ").",
          ),
        );
      }
    });
  });
}

async function waitForPreviewRoute() {
  const deadline = Date.now() + 10_000;
  let lastError;

  while (Date.now() < deadline) {
    try {
      return await fetch(previewUrl, {
        headers: { accept: "text/html" },
        signal: AbortSignal.timeout(2_000),
      });
    } catch (error) {
      lastError = error;
      await delay(100);
    }
  }

  throw new Error("The production preview did not become ready.", { cause: lastError });
}

async function verifyClientAssets(html) {
  const scriptTag = [...html.matchAll(/<script\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .find((tag) => /\btype=["']module["']/i.test(tag) && /\bsrc=/i.test(tag));

  assert.ok(scriptTag, "SSR HTML should include the generated hydration entry.");
  const scriptSrc = scriptTag.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  assert.ok(scriptSrc, "The hydration entry should have a source URL.");

  const scriptResponse = await fetch(new URL(scriptSrc, previewUrl), {
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(scriptResponse.status, 200, "The generated hydration entry should be served.");
  assert.match(
    scriptResponse.headers.get("content-type") ?? "",
    /javascript/i,
    "The hydration entry should use a JavaScript content type.",
  );
  assert.ok(
    (await scriptResponse.text()).length > 0,
    "The generated hydration entry should not be empty.",
  );

  const stylesheetTags = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => tag);
  const stylesheetHrefs = stylesheetTags
    .filter((tag) => /\brel=["'][^"']*\bstylesheet\b[^"']*["']/i.test(tag))
    .map((tag) => tag.match(/\bhref=["']([^"']+)["']/i)?.[1])
    .filter((href) => href !== undefined);

  assert.ok(stylesheetHrefs.length > 0, "SSR HTML should link the fixture's production stylesheet.");

  for (const href of stylesheetHrefs) {
    const response = await fetch(new URL(href, previewUrl), {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200, "The generated stylesheet should be served: " + href);
    assert.match(
      response.headers.get("content-type") ?? "",
      /text\/css/i,
      "The generated stylesheet should use a CSS content type: " + href,
    );
  }

  return { scriptSrc, stylesheetCount: stylesheetHrefs.length };
}

async function verifyServerFunctionEndpoint() {
  const response = await fetch(new URL("/__vynn/server-function", previewUrl), {
    method: "POST",
    headers: {
      origin: previewUrl.origin,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      id: "vynn_00000000000000000000",
      args: [],
    }),
    signal: AbortSignal.timeout(5_000),
  });

  assert.equal(response.status, 404, "The production RPC handler should resolve unknown function IDs.");
  assert.match(
    response.headers.get("content-type") ?? "",
    /application\/json/i,
    "The production RPC handler should respond with JSON.",
  );

  const payload = await response.json();
  assert.equal(payload.ok, false);
  assert.equal(payload.error, "Unknown Vynn server function.");
}

async function main() {
  try {
    await buildFixture();

    previewServer = await preview({
      root: fixtureRoot,
      configFile,
      preview: {
        host,
        port,
        strictPort: true,
      },
    });

    const response = await waitForPreviewRoute();
    assert.equal(response.status, 200, "The production application should return HTTP 200.");
    assert.match(
      response.headers.get("content-type") ?? "",
      /text\/html/i,
      "The production application should return HTML.",
    );

    const html = await response.text();
    assert.match(html, /Vynn production preview fixture/, "The fixture document title should be SSR-rendered.");
    assert.match(html, /Production preview fixture/, "The fixture page should be SSR-rendered.");
    assert.match(html, /id=["']counter["']/i, "The fixture's interactive counter should be present in the SSR output.");

    const assets = await verifyClientAssets(html);
    await verifyServerFunctionEndpoint();

    console.log(
      "Production preview smoke check passed: SSR HTML, hydration entry " +
        assets.scriptSrc +
        ", " +
        assets.stylesheetCount +
        " stylesheet(s), and server-function RPC dispatch.",
    );
  } finally {
    if (previewServer?.httpServer) {
      await new Promise((resolveClose, rejectClose) => {
        previewServer.httpServer.close((error) => {
          if (error) rejectClose(error);
          else resolveClose();
        });
      });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
