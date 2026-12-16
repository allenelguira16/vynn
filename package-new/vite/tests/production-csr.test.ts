import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preview, type PreviewServer } from "vite";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/production-csr-app");
const configFile = resolve(fixtureRoot, "vite.config.ts");
const viteCli = resolve(packageRoot, "node_modules/vite/bin/vite.js");
const execFileAsync = promisify(execFile);

let previewServer: PreviewServer | undefined;
let previewOrigin = "";

describe("production CSR deployment integration", () => {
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

    const address = previewServer.httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("The Vite CSR preview server did not receive a TCP address.");
    }
    previewOrigin = `http://127.0.0.1:${address.port}`;
  }, 120_000);

  afterAll(async () => {
    if (previewServer) await previewServer.close();
  });

  it("serves the server-rendered static shell and a compiled client entry", async () => {
    const response = await fetch(
      new URL("/csr/catalog?filter=active", previewOrigin),
      { headers: { accept: "text/html" } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/html/i);

    const html = await response.text();
    expect(html).toContain("<title>Vynn production CSR shell</title>");
    expect(html).toContain("Vynn static CSR document shell");
    expect(html).not.toContain("Vynn production CSR application");

    const clientEntry = html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1];
    const stylesheet = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/)?.[1];
    expect(clientEntry).toMatch(/^\/csr\/assets\/.*\.js$/);
    expect(stylesheet).toMatch(/^\/csr\/assets\/.*\.css$/);

    const [clientResponse, stylesheetResponse] = await Promise.all([
      fetch(new URL(clientEntry!, previewOrigin)),
      fetch(new URL(stylesheet!, previewOrigin)),
    ]);
    expect(clientResponse.status).toBe(200);
    expect(clientResponse.headers.get("content-type")).toMatch(/javascript/i);
    expect(stylesheetResponse.status).toBe(200);
    expect(stylesheetResponse.headers.get("content-type")).toContain("text/css");

    const clientCode = await clientResponse.text();
    expect(clientCode).toContain("Vynn production CSR application");
    expect(clientCode).toContain("csr-app");
  });
});
