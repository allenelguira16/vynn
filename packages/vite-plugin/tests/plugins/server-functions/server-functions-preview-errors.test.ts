import { afterEach, describe, expect, it, vi } from "vitest";

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import type { IncomingMessage, ServerResponse } from "node:http";

import { serverFunctionsPlugin } from "../../../src/plugins/server-functions/index.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

type PreviewMiddleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: Error) => void,
) => void;

function createPreview(root: string, handlerSource: string) {
  const serverOutput = join(root, "dist", "server");
  mkdirSync(serverOutput, { recursive: true });
  writeFileSync(
    join(serverOutput, "package.json"),
    JSON.stringify({ type: "module" }),
    "utf8",
  );
  writeFileSync(join(serverOutput, "server.js"), handlerSource, "utf8");

  const plugin = serverFunctionsPlugin({ endpoint: "/rpc" });
  const configResolved = plugin.configResolved as (config: unknown) => void;
  configResolved.call(plugin, {
    root,
    command: "serve",
    base: "/",
    build: { ssr: false, outDir: "dist" },
    environments: {
      client: { build: { outDir: "dist/client" } },
      ssr: { build: { outDir: "dist/server" } },
    },
  });

  let middleware: PreviewMiddleware | undefined;
  const configurePreviewServer = plugin.configurePreviewServer as (
    server: unknown,
  ) => (() => void) | undefined;
  configurePreviewServer.call(plugin, {
    config: { preview: { headers: {} } },
    middlewares: {
      use(callback: PreviewMiddleware) {
        middleware = callback;
      },
    },
  })?.();

  if (!middleware) throw new Error("Preview middleware was not registered.");
  return middleware;
}

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "vynn-server-functions-preview-"));
  roots.push(root);
  return root;
}

function createRequest(): IncomingMessage {
  return Object.assign(Readable.from([]), {
    url: "/rpc",
    method: "POST",
    headers: { host: "app.test" },
    socket: { encrypted: false },
  }) as unknown as IncomingMessage;
}

describe("standalone server-function preview error handling", () => {
  it("destroys a response when the handler fails after headers were sent", async () => {
    const middleware = createPreview(
      createRoot(),
      'export async function handleServerFunctionRequest() { throw new Error("handler failed"); }',
    );
    const response = {
      destroyed: false,
      writableEnded: false,
      headersSent: true,
      destroy: vi.fn(),
    };
    const next = vi.fn();

    middleware(
      createRequest(),
      response as unknown as ServerResponse,
      next,
    );
    await vi.waitFor(() => expect(response.destroy).toHaveBeenCalledOnce());
    expect(response.destroy).toHaveBeenCalledWith(
      expect.objectContaining({ message: "handler failed" }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("does not forward handler failures after the response has ended", async () => {
    const middleware = createPreview(
      createRoot(),
      'export async function handleServerFunctionRequest() { throw new Error("late failure"); }',
    );
    let endCheckObserved = false;
    const response = {
      destroyed: false,
      get writableEnded() {
        endCheckObserved = true;
        return true;
      },
      headersSent: false,
      destroy: vi.fn(),
    };
    const next = vi.fn();

    middleware(
      createRequest(),
      response as unknown as ServerResponse,
      next,
    );
    await vi.waitFor(() => expect(endCheckObserved).toBe(true));

    expect(response.destroy).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("normalizes non-Error handler failures before forwarding them to Vite", async () => {
    const middleware = createPreview(
      createRoot(),
      'export async function handleServerFunctionRequest() { throw "handler failed"; }',
    );
    const response = {
      destroyed: false,
      writableEnded: false,
      headersSent: false,
      destroy: vi.fn(),
    };
    const next = vi.fn();

    middleware(
      createRequest(),
      response as unknown as ServerResponse,
      next,
    );
    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: "handler failed" }),
    );
    expect(response.destroy).not.toHaveBeenCalled();
  });
});
