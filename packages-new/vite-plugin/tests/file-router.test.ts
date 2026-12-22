import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { transformFileRouterCalls } from "../src/file-router.js";
import { vynn } from "../src/index.js";

let projectRoot = "";
afterEach(() => {
  if (projectRoot) {
    rmSync(projectRoot, { recursive: true, force: true });
    projectRoot = "";
  }
});

function createProject(): string {
  projectRoot = mkdtempSync(join(tmpdir(), "vynn-new-file-router-"));
  mkdirSync(join(projectRoot, "src", "app"), { recursive: true });
  return projectRoot;
}

function writeRoute(relativePath: string, source: string): string {
  const path = resolve(projectRoot, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, source, "utf8");
  return path;
}

describe("VRE2 file-router Vite transform", () => {
  it("injects an import.meta.glob and metadata for page, layout and not-found files", () => {
    const root = createProject();
    writeRoute("src/app/page.tsx", "export default function Home() { return null; }");
    writeRoute("src/app/layout.tsx", "export const beforeLoad = async () => undefined; export default function Layout() { return null; }");
    writeRoute("src/app/about/page.tsx", "export const search = schema; export default function About() { return null; }");
    writeRoute("src/app/users/[id]/page.tsx", "export function beforeLoad() {} export default function User() { return null; }");
    writeRoute("src/app/not-found.tsx", "export default function NotFound() { return null; }");
    writeRoute("src/app/_private/page.tsx", "export default function Private() { return null; }");
    writeRoute("src/app/components/button.tsx", "export default function Button() { return null; }");

    const watched: string[] = [];
    const source = [
      'import { toFileRouter as routesFromFiles } from "@vynn-new/router";',
      'export const routes = routesFromFiles("./app");'
    ].join("\n");

    const transformed = transformFileRouterCalls(
      source,
      resolve(root, "src", "routes.ts"),
      root,
      path => watched.push(path)
    );

    expect(transformed).not.toBeNull();
    expect(transformed).toContain('routesFromFiles("/src/app", import.meta.glob(');
    expect(transformed).toContain('"path":"/src/app/page.tsx","kind":"page"');
    expect(transformed).toContain('"path":"/src/app/layout.tsx","kind":"layout","beforeLoad":true');
    expect(transformed).toContain('"path":"/src/app/about/page.tsx","kind":"page","beforeLoad":false,"search":true');
    expect(transformed).toContain('"path":"/src/app/users/[id]/page.tsx","kind":"page","beforeLoad":true,"search":false');
    expect(transformed).toContain('"kind":"not-found"');
    expect(transformed).not.toContain("_private");
    expect(transformed).not.toContain("components/button");
    expect(watched).toContain(resolve(root, "src/app/page.tsx"));
    expect(readFileSync(resolve(root, "src/app/page.tsx"), "utf8")).toContain("Home");
  });

  it("supports Vite-root absolute directories and rejects invalid directories", () => {
    const root = createProject();
    writeRoute("src/app/page.tsx", "export default function Home() { return null; }");
    const importer = resolve(root, "src/routes.ts");

    const transformed = transformFileRouterCalls(
      'import { toFileRouter } from "@vynn-new/router"; toFileRouter("/src/app");',
      importer,
      root
    );
    expect(transformed).toContain('toFileRouter("/src/app", import.meta.glob(');

    expect(() => transformFileRouterCalls(
      'import { toFileRouter } from "@vynn-new/router"; toFileRouter("./missing");',
      importer,
      root
    )).toThrow("App directory does not exist");
  });

  it("rejects files without default exports and unsupported parallel/intercepting folders", () => {
    const root = createProject();
    writeRoute("src/app/page.tsx", "export const Page = true;");
    const source = 'import { toFileRouter } from "@vynn-new/router"; toFileRouter("/src/app");';
    expect(() => transformFileRouterCalls(source, resolve(root, "src/routes.ts"), root))
      .toThrow("must have a default component export");

    const parallelRoot = createProject();
    writeRoute("src/app/@modal/page.tsx", "export default function Modal() { return null; }");
    expect(() => transformFileRouterCalls(source, resolve(parallelRoot, "src/routes.ts"), parallelRoot))
      .toThrow("Parallel route slots are not supported yet");
  });

  it("tracks route importers for HMR and invalidates them when a route file changes", async () => {
    const root = createProject();
    const page = writeRoute("src/app/page.tsx", "export default function Home() { return null; }");
    const importer = resolve(root, "src/routes.ts");
    const plugin = vynn();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root });

    const transform = plugin.transform as (
      this: { addWatchFile(file: string): void; resolve(specifier: string): Promise<null> },
      code: string,
      id: string,
      options?: { ssr?: boolean }
    ) => Promise<{ code: string; map: null } | null>;

    const watched: string[] = [];
    const transformed = await transform.call(
      {
        addWatchFile: path => watched.push(path),
        resolve: async () => null
      },
      'import { toFileRouter } from "@vynn-new/router"; export const routes = toFileRouter("./app");',
      importer
    );
    expect(transformed?.code).toContain('toFileRouter("/src/app", import.meta.glob(');
    expect(watched).toContain(page);

    const invalidated: unknown[] = [];
    const handleHotUpdate = plugin.handleHotUpdate as (context: {
      file: string;
      modules: unknown[];
      server: {
        moduleGraph: {
          getModuleById(id: string): unknown;
          invalidateModule(module: unknown): void;
        };
      };
    }) => unknown;

    const importerModule = { id: importer };
    const result = handleHotUpdate.call(plugin, {
      file: page,
      modules: [],
      server: {
        moduleGraph: {
          getModuleById: id => id === importer ? importerModule : undefined,
          invalidateModule: module => invalidated.push(module)
        }
      }
    });
    expect(result).toEqual([importerModule]);
    expect(invalidated).toEqual([importerModule]);
  });
});
