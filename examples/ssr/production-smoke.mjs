import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { preview } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const configFile = resolve(scriptDirectory, "vite.config.ts");
const server = await preview({
  configFile,
  logLevel: "silent",
  preview: {
    host: "127.0.0.1",
    port: 0,
    strictPort: true
  }
});

const address = server.httpServer.address();
if (!address || typeof address === "string") {
  await server.close();
  throw new Error("[SSR production smoke] Vite preview did not open a TCP port.");
}
const origin = "http://127.0.0.1:" + address.port;
const htmlHeaders = { headers: { accept: "text/html" } };

try {
  const homeResponse = await fetch(origin + "/", htmlHeaders);
  const homeHtml = await homeResponse.text();
  assert.equal(homeResponse.status, 200);
  assert.match(homeResponse.headers.get("content-type") ?? "", /text\/html/i);
  assert.equal(homeResponse.headers.get("cache-control"), "no-store");
  assert.match(homeHtml, /HTML first\. JavaScript after\./);
  assert.match(homeHtml, /Count: /);
  assert.match(homeHtml, /Count2: /);
  assert.match(homeHtml, /data-vynn-async-bootstrap/);

  const clientEntry = homeHtml.match(/<script\b[^>]*\bsrc=["']([^"']+\.js)["']/)?.[1];
  assert.ok(clientEntry, "the built document should reference a hashed client entry");
  const clientResponse = await fetch(new URL(clientEntry, origin));
  assert.equal(clientResponse.status, 200);
  assert.match(clientResponse.headers.get("content-type") ?? "", /javascript/i);

  const aboutResponse = await fetch(origin + "/about", htmlHeaders);
  const aboutHtml = await aboutResponse.text();
  assert.equal(aboutResponse.status, 200);
  assert.match(aboutHtml, /About the VRE2 router/);

  const userResponse = await fetch(origin + "/users/42?tab=activity", htmlHeaders);
  const userHtml = await userResponse.text();
  assert.equal(userResponse.status, 200);
  assert.match(userHtml, /User profile/);
  assert.match(userHtml, /42/);
  assert.match(userHtml, /activity/);

  const redirectResponse = await fetch(origin + "/users/0", {
    ...htmlHeaders,
    redirect: "manual"
  });
  assert.equal(redirectResponse.status, 302);
  assert.equal(redirectResponse.headers.get("location"), "/about");

  const missingResponse = await fetch(origin + "/missing", htmlHeaders);
  const missingHtml = await missingResponse.text();
  assert.equal(missingResponse.status, 404);
  assert.match(missingHtml, /Page not found/);

  const serverFunctionManifest = JSON.parse(
    await readFile(resolve(scriptDirectory, "dist/server/server-functions-manifest.json"), "utf8")
  );
  assert.equal(serverFunctionManifest.version, 1);
  const saveAboutMessage = serverFunctionManifest.functions.find(
    entry => entry.moduleId === "src/routes/about-action.ts" &&
      entry.exportName.startsWith("__vynn_server_fn_")
  );
  assert.ok(
    saveAboutMessage,
    "the production manifest should include the server function inside the lazy About route"
  );

  const rpcMethodResponse = await fetch(origin + "/__vynn/server-function", {
    method: "GET",
    headers: { accept: "application/json" }
  });
  assert.equal(rpcMethodResponse.status, 405);

  const rpcResponse = await fetch(origin + "/__vynn/server-function", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      origin
    },
    body: JSON.stringify({
      version: 1,
      id: saveAboutMessage.id,
      args: ["array", [["string", "hello from the lazy route"]]],
      captures: ["array", []]
    })
  });
  assert.equal(rpcResponse.status, 200);
  const rpcPayload = await rpcResponse.json();
  assert.equal(rpcPayload.ok, true);
  assert.deepEqual(rpcPayload.value, ["string", "Saved from the lazy route: hello from the lazy route"]);

  console.log("[SSR production smoke] Fetch handler, streaming document, assets, deep links, redirects, 404, server-function manifest, and production RPC passed.");
} finally {
  await server.close();
}
