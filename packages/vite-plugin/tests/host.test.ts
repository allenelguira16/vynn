import { describe, expect, it, vi } from "vitest";

import type { ResolvedConfig } from "vite";

import {
  handleVynnDevRequest,
  hasExternalViteDeployment,
  isRunnableViteEnvironment,
  loadVynnSsrHandler,
  VYNN_SSR_HANDLER_ID,
} from "../src/host.ts";

function makeConfig(overrides: Record<string, unknown> = {}): ResolvedConfig {
  return {
    plugins: [],
    environments: {
      client: {},
      // Vite 8 resolves a default environment factory for the built-in SSR
      // environment even when the project has not installed a runtime provider.
      ssr: {
        consumer: "server",
        dev: { createEnvironment: () => ({}) },
      },
    },
    ...overrides,
  } as unknown as ResolvedConfig;
}

describe("Vynn Vite deployment detection", () => {
  it("recognizes runnable environments structurally", () => {
    expect(isRunnableViteEnvironment(undefined)).toBe(false);
    expect(isRunnableViteEnvironment({})).toBe(false);
    expect(isRunnableViteEnvironment({ runner: {} })).toBe(true);
  });

  it("does not treat Vite's built-in client and SSR environments as an external deployment", () => {
    expect(hasExternalViteDeployment(makeConfig())).toBe(false);
  });

  it("detects a deployment plugin that participates in build orchestration", () => {
    expect(
      hasExternalViteDeployment(
        makeConfig({
          plugins: [
            {
              name: "example-deployment",
              buildApp: { handler: async () => {} },
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it("detects a provider-owned runtime environment without relying on its name", () => {
    expect(
      hasExternalViteDeployment(
        makeConfig({
          environments: {
            client: {},
            ssr: {
              consumer: "server",
              dev: { createEnvironment: () => ({}) },
            },
            worker: { consumer: "server" },
          },
        }),
      ),
    ).toBe(true);
  });

  it("does not mistake Vite's default SSR environment factory for an external runtime", () => {
    expect(
      hasExternalViteDeployment(
        makeConfig({
          environments: {
            client: {},
            ssr: {
              consumer: "server",
              dev: { createEnvironment: () => ({}) },
            },
          },
        }),
      ),
    ).toBe(false);
  });

  it("detects a custom runtime factory on an additional server environment", () => {
    expect(
      hasExternalViteDeployment(
        makeConfig({
          environments: {
            client: {},
            ssr: {
              consumer: "server",
              dev: { createEnvironment: () => ({}) },
            },
            worker: {
              consumer: "server",
              dev: { createEnvironment: () => ({}) },
            },
          },
        }),
      ),
    ).toBe(true);
  });
});


describe("Vynn SSR host helpers", () => {
  it("loads the generated SSR handler from the runnable environment", async () => {
    const importModule = vi.fn(async (id: string) => {
      expect(id).toBe(VYNN_SSR_HANDLER_ID);
      return {
        handleRequest: async () => new Response("rendered"),
      };
    });
    const server = {
      environments: { ssr: { runner: { import: importModule } } },
    } as never;

    const handler = await loadVynnSsrHandler(server);
    expect(handler.handleRequest).toBeTypeOf("function");
    expect(importModule).toHaveBeenCalledOnce();
  });

  it("rejects an SSR environment without a module runner", async () => {
    await expect(
      loadVynnSsrHandler({ environments: { ssr: {} } } as never),
    ).rejects.toThrow("does not expose a Module Runner");
  });

  it("rejects a loaded module without handleRequest", async () => {
    const server = {
      environments: { ssr: { runner: { import: async () => ({}) } } },
    };

    await expect(loadVynnSsrHandler(server as never)).rejects.toThrow(
      "does not export handleRequest()",
    );
  });

  it("forwards development requests with a request-scoped CSS resolver", async () => {
    const request = new Request("https://example.test/page?sort=name");
    const response = new Response("page");
    let resolveCss: ((moduleIds: ReadonlySet<string>) => Promise<unknown[]>) | undefined;
    const handleRequest = vi.fn(async (_request: Request, cssSource?: unknown) => {
      if (typeof cssSource === "function") {
        resolveCss = cssSource as (moduleIds: ReadonlySet<string>) => Promise<unknown[]>;
      }
      return response;
    });
    const server = {
      environments: {
        ssr: { runner: { import: async () => ({ handleRequest }) } },
      },
    };

    await expect(handleVynnDevRequest(server as never, request)).resolves.toBe(response);
    expect(handleRequest).toHaveBeenCalledOnce();
    expect(handleRequest.mock.calls[0][0]).toBe(request);
    expect(resolveCss).toBeTypeOf("function");
    await expect(resolveCss?.(new Set(["src/pages/home/page.tsx"]))).resolves.toEqual([]);
  });
});
