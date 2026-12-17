import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { CLIENT_ENTRY_ID } from "../src/plugins/app/shared.ts";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixturesRoot = resolve(packageRoot, "tests/fixtures");

type RunningServer = {
  server: ViteDevServer;
  origin: string;
};

async function startDevServer(configFile: string): Promise<RunningServer> {
  const server = await createServer({
    configFile,
    logLevel: "silent",
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: true,
    },
  });

  await server.listen();

  const address = server.httpServer?.address();
  if (!address || typeof address === "string") {
    await server.close();
    throw new Error("The Vite development server did not receive a TCP address.");
  }

  return {
    server,
    origin: "http://127.0.0.1:" + address.port,
  };
}

describe("development CSR and SSR rendering integration", () => {
  let csr: RunningServer | undefined;
  let ssr: RunningServer | undefined;

  beforeAll(async () => {
    [csr, ssr] = await Promise.all([
      startDevServer(resolve(fixturesRoot, "production-csr-app/vite.config.ts")),
      startDevServer(resolve(fixturesRoot, "production-ssr-app/vite.config.ts")),
    ]);
  }, 120_000);

  afterAll(async () => {
    await Promise.all([
      csr?.server.close(),
      ssr?.server.close(),
    ]);
  });

  it("serves the CSR document shell and a runnable generated client entry", async () => {
    const response = await fetch(
      new URL("/csr/development-csr?source=dev", csr!.origin),
      { headers: { accept: "text/html" } },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/html/i);

    const html = await response.text();
    expect(html).toContain("<title>Vynn production CSR shell</title>");
    expect(html).toContain("Vynn static CSR document shell");
    expect(html).not.toContain("Vynn production CSR application");

    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)]
      .map(match => match[1]!)
      .filter(src => !src.includes("/@vite/client"));
    const clientEntry = scripts.find(src =>
      src.includes("__x00__virtual:vynn/client-entry"),
    );

    expect(clientEntry).toBeDefined();

    const entryResponse = await fetch(new URL(clientEntry!, csr!.origin));
    expect(entryResponse.status).toBe(200);
    expect(entryResponse.headers.get("content-type")).toMatch(/javascript/i);

    const entryCode = await entryResponse.text();
    expect(entryCode).toContain("renderToDom");

    const appResponse = await fetch(new URL("/csr/src/App.tsx", csr!.origin));
    expect(appResponse.status).toBe(200);
    const appCode = await appResponse.text();
    expect(appCode).toContain("Vynn production CSR application");
  });

  it("executes the generated CSR entry and mounts the app into the DOM", async () => {
    const require = createRequire(import.meta.url);
    const { JSDOM } = require("jsdom") as {
      JSDOM: new (html: string, options: { url: string }) => {
        window: Window & { close(): void };
      };
    };
    const dom = new JSDOM(
      "<!doctype html><html><head></head><body></body></html>",
      { url: new URL("/csr/client-runtime?mode=dev", csr!.origin).href },
    );
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

    try {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: dom.window,
      });
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        writable: true,
        value: dom.window.document,
      });

      // Execute the generated client entry through Vite's module runner.
      // This exercises the same App import and renderToDom call served to browsers.
      await csr!.server.ssrLoadModule(CLIENT_ENTRY_ID);

      expect(dom.window.document.querySelector("#csr-app")?.textContent)
        .toContain("Vynn production CSR application");
      expect(dom.window.document.querySelector("#csr-app p")?.textContent)
        .toBe("/csr/client-runtime?mode=dev");
    } finally {
      if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
      else Reflect.deleteProperty(globalThis, "window");

      if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
      else Reflect.deleteProperty(globalThis, "document");

      dom.window.close();
    }
  });

  it("renders the SSR app and request metadata in the development server", async () => {
    const requestPath = "/mounted/development-ssr?filter=active";
    const response = await fetch(new URL(requestPath, ssr!.origin), {
      headers: { accept: "text/html" },
    });

    expect(response.status).toBe(202);
    expect(response.headers.get("content-type")).toMatch(/text\/html/i);
    expect(response.headers.get("x-vynn-deployment-fixture")).toBe("production");
    expect(response.headers.get("set-cookie")).toContain("deployment=verified");

    const html = await response.text();
    expect(html).toContain("<title>Vynn production deployment fixture</title>");
    expect(html).toContain("Vynn production deployment fixture");
    expect(html).toContain(requestPath);
    expect(html).toContain("type=\"module\"");
  });
});
