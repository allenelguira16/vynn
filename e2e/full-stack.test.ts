import { createRequire } from "node:module";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = resolve(repoRoot, "e2e/fixtures/full-stack-app");
const configFile = resolve(fixtureRoot, "vite.config.ts");
const vitePackageRoot = resolve(repoRoot, "packages/vite");
const viteRequire = createRequire(resolve(vitePackageRoot, "package.json"));
const { JSDOM } = viteRequire("jsdom") as {
  JSDOM: new (
    html: string,
    options: { url: string; runScripts: "dangerously"; pretendToBeVisual: boolean },
  ) => {
    window: Window & {
      close(): void;
      $AD?: Record<string, unknown>;
      __vynnPageMounted?: boolean;
      __vynnRouter?: { navigate(to: string): void; dispose(): void };
    };
  };
};
const viteCli = resolve(vitePackageRoot, "node_modules/vite/bin/vite.js");
const execFileAsync = promisify(execFile);

function getOrigin(server: Server): string {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The full-stack E2E server did not receive a TCP address.");
  }
  return "http://127.0.0.1:" + address.port;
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
  return getOrigin(server);
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) return;
  server.closeAllConnections();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close(error => error ? rejectClose(error) : resolveClose());
  });
}

function installBrowserGlobals(window: Window): () => void {
  const view = window as Window & Record<string, unknown>;
  const globals: Record<string, unknown> = {
    window,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Document: window.Document,
    DocumentFragment: window.DocumentFragment,
    Event: window.Event,
    MouseEvent: window.MouseEvent,
    KeyboardEvent: window.KeyboardEvent,
    MutationObserver: window.MutationObserver,
    DOMParser: window.DOMParser,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
    history: window.history,
  };

  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      enumerable: false,
      writable: true,
      value,
    });
  }

  Object.defineProperty(view, "fetch", {
    configurable: true,
    value: globalThis.fetch.bind(globalThis),
  });

  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

describe("root full-stack production E2E", () => {
  it("builds, serves, hydrates, updates keyed rows, and navigates lazy routes", async () => {
    await execFileAsync(process.execPath, [viteCli, "build", "--config", configFile], {
      cwd: fixtureRoot,
      env: { ...process.env, NODE_ENV: "production" },
      timeout: 240_000,
      maxBuffer: 16 * 1024 * 1024,
    });

    const adapterPath = join(fixtureRoot, "dist/server/node.js");
    const adapter = await import(pathToFileURL(adapterPath).href + "?e2e=" + Date.now()) as {
      listener: Parameters<typeof createServer>[0];
    };
    const server = createServer(adapter.listener);
    let dom: InstanceType<typeof JSDOM> | undefined;
    let restoreGlobals: (() => void) | undefined;
    const hydrationWarnings = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const origin = await listen(server);
      const response = await fetch(new URL("/", origin), {
        headers: { accept: "text/html" },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/text\/html/i);

      const html = await response.text();
      expect(html).toContain("<title>Vynn full-stack E2E</title>");
      expect(html).toContain("Full-stack PokeDex");
      expect(html).toContain("Bulbasaur");
      expect(html).toContain("Ivysaur");

      const clientEntry = html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1];
      expect(clientEntry).toMatch(/^\/assets\/.+\.js$/);

      const clientPath = resolve(
        fixtureRoot,
        "dist/client",
        decodeURIComponent(new URL(clientEntry!, origin).pathname).replace(/^\/+/, ""),
      );

      dom = new JSDOM(html, {
        url: origin + "/",
        runScripts: "dangerously",
        pretendToBeVisual: true,
      });
      const window = dom.window;
      restoreGlobals = installBrowserGlobals(window);

      // The inline SSR resource snapshot must execute before the client bundle
      // starts. The async $store initializer should not run again in the browser.
      expect(window.$AD).toBeDefined();
      // JSDOM evaluates inline SSR scripts in its own realm, but this harness
      // imports the production bundle in Node's realm. Recreate the JSON
      // snapshot here so plain objects have the same Object.prototype as the
      // imported client runtime, as they would in a real browser page.
      window.$AD = JSON.parse(JSON.stringify(window.$AD ?? {}));
      const serverRows = Array.from(window.document.querySelectorAll("#pokedex-page tbody tr"));
      expect(serverRows).toHaveLength(2);
      expect(serverRows.map(row => row.querySelector(".pokemon-name")?.textContent))
        .toEqual(["Bulbasaur", "Ivysaur"]);

      // Execute the actual production browser entry, not a hand-written test
      // renderer. This exercises @vynn/client, @vynn/render, @vynn/reactivity,
      // the compiled app, and the file router from the built package graph.
      await import(pathToFileURL(clientPath).href + "?e2e=" + Date.now());

      await vi.waitFor(() => {
        expect(window.__vynnPageMounted).toBe(true);
        expect(window.__vynnRouter).toBeDefined();
      });

      const hydratedRows = Array.from(window.document.querySelectorAll("#pokedex-page tbody tr"));
      expect(hydratedRows).toHaveLength(2);
      expect(hydratedRows[0]).toBe(serverRows[0]);
      expect(hydratedRows[1]).toBe(serverRows[1]);
      expect(window.document.querySelector("#click-count")?.textContent).toBe("0");
      expect(hydrationWarnings).not.toHaveBeenCalled();
      expect(Object.keys(window.$AD ?? {})).toHaveLength(0);

      const increment = window.document.querySelector("#increment");
      increment?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, button: 0 }));
      await vi.waitFor(() => {
        expect(window.document.querySelector("#click-count")?.textContent).toBe("1");
      });

      const reverse = window.document.querySelector("#reverse");
      reverse?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, button: 0 }));
      await vi.waitFor(() => {
        const names = Array.from(
          window.document.querySelectorAll("#pokedex-page tbody .pokemon-name"),
        ).map(node => node.textContent);
        expect(names).toEqual(["Ivysaur", "Bulbasaur"]);
      });

      const reorderedRows = Array.from(
        window.document.querySelectorAll("#pokedex-page tbody tr"),
      );
      expect(reorderedRows[0]).toBe(serverRows[1]);
      expect(reorderedRows[1]).toBe(serverRows[0]);
      expect(Array.from(
        window.document.querySelectorAll("#pokedex-page tbody .pokemon-index"),
      ).map(node => node.textContent)).toEqual(["1", "2"]);

      const detailsLink = window.document.querySelector('a[href="/details"]');
      expect(detailsLink).not.toBeNull();
      detailsLink?.dispatchEvent(new window.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      }));

      await vi.waitFor(() => {
        expect(window.document.querySelector("#details-page")).not.toBeNull();
      });
      expect(window.location.pathname).toBe("/details");
      expect(window.document.querySelector("#details-page h1")?.textContent)
        .toBe("Pokémon details");
    } finally {
      hydrationWarnings.mockRestore();
      if (dom?.window.__vynnRouter) dom.window.__vynnRouter.dispose();
      dom?.window.close();
      restoreGlobals?.();
      await closeServer(server);
    }
  }, 240_000);
});
