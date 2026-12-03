import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { promisify } from "node:util";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preview, type PreviewServer } from "vite";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/production-ssr-app");
const configFile = resolve(fixtureRoot, "vite.config.ts");
const viteCli = resolve(packageRoot, "node_modules/vite/bin/vite.js");
const execFileAsync = promisify(execFile);
const requestPath = "/mounted/items?filter=active";

let previewServer: PreviewServer | undefined;
let previewOrigin = "";
let nodeServer: Server | undefined;
let nodeOrigin = "";

function serverOrigin(server: Server): string {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The production test server did not receive a TCP address.");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error) => rejectListen(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolveListen();
    });
  });

  return serverOrigin(server);
}

async function closeNodeServer(server: Server): Promise<void> {
  if (!server.listening) return;
  server.closeAllConnections();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close(error => {
      if (error) rejectClose(error);
      else resolveClose();
    });
  });
}

async function requestProductionDocument(origin: string) {
  const response = await fetch(new URL(requestPath, origin), {
    headers: { accept: "text/html" },
  });
  expect(response.status).toBe(202);
  expect(response.headers.get("content-type")).toMatch(/text\/html/i);
  expect(response.headers.get("x-vynn-deployment-fixture")).toBe("production");
  expect(response.headers.get("set-cookie")).toContain("deployment=verified");

  const html = await response.text();
  expect(html).toContain("Vynn production deployment fixture");
  expect(html).toContain(requestPath);

  const clientEntry = html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1];
  const stylesheet = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/)?.[1];

  expect(clientEntry).toMatch(/^\/mounted\/assets\/.*\.js$/);
  expect(stylesheet).toMatch(/^\/mounted\/assets\/.*\.css$/);

  return { html, clientEntry: clientEntry!, stylesheet: stylesheet! };
}

describe("production SSR deployment integration", () => {
  beforeAll(async () => {
    await execFileAsync(process.execPath, [viteCli, "build", "--config", configFile], {
      cwd: fixtureRoot,
      env: { ...process.env, NODE_ENV: "production" },
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    });

    previewServer = await preview({
      configFile,
      logLevel: "silent",
      preview: {
        host: "127.0.0.1",
        port: 0,
        strictPort: true,
      },
    });

    const previewAddress = previewServer.httpServer.address();
    if (!previewAddress || typeof previewAddress === "string") {
      throw new Error("The Vite preview server did not receive a TCP address.");
    }
    previewOrigin = `http://127.0.0.1:${previewAddress.port}`;

    const nodeAdapter = await import(
      pathToFileURL(join(fixtureRoot, "dist/server/node.js")).href
    );
    nodeServer = createServer(nodeAdapter.listener);
    nodeOrigin = await listen(nodeServer);
  }, 120_000);

  afterAll(async () => {
    if (previewServer) await previewServer.close();
    if (nodeServer) await closeNodeServer(nodeServer);
  });

  it("serves mounted production SSR output and generated assets through Vite preview", async () => {
    const { clientEntry, stylesheet } = await requestProductionDocument(previewOrigin);

    const clientResponse = await fetch(new URL(clientEntry, previewOrigin));
    expect(clientResponse.status).toBe(200);
    expect(clientResponse.headers.get("content-type")).toMatch(/javascript/i);

    const stylesheetResponse = await fetch(new URL(stylesheet, previewOrigin));
    expect(stylesheetResponse.status).toBe(200);
    expect(stylesheetResponse.headers.get("content-type")).toMatch(/text\/css/i);
  });

  it("serves the same mounted SSR route through the generated Node adapter", async () => {
    await requestProductionDocument(nodeOrigin);
  });
});
