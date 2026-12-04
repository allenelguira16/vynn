import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { transformFileRouterCalls, vynnFileRouterPlugin } from "../../src/plugins/file-router";

let projectRoot = "";

afterEach(() => {
  if (projectRoot) {
    rmSync(projectRoot, { recursive: true, force: true });
    projectRoot = "";
  }
});

function createProject(): string {
  projectRoot = mkdtempSync(join(tmpdir(), "vynn-file-router-"));
  mkdirSync(join(projectRoot, "src", "app"), { recursive: true });
  return projectRoot;
}

function writeAppFile(path: string, source: string): void {
  const absolutePath = join(projectRoot, path);
  mkdirSync(join(absolutePath, ".."), { recursive: true });
  writeFileSync(absolutePath, source, "utf8");
}

describe("Vynn App Router transform", () => {
  it("injects a static glob for route special files", () => {
    const root = createProject();

    writeAppFile("src/app/page.tsx", "export default function Home() { return null; }");
    writeAppFile("src/app/not-found.tsx", "export default function NotFound() { return null; }");
    writeAppFile(
      "src/app/blog/not-found.tsx",
      "export default function BlogNotFound() { return null; }",
    );
    writeAppFile(
      "src/app/layout.tsx",
      "export const beforeLoad = async () => undefined; export default function RootLayout() { return null; }",
    );
    writeAppFile(
      "src/app/about/page.tsx",
      "export const beforeLoad = async () => undefined; export const search = {}; export default function About() { return null; }",
    );
    writeAppFile(
      "src/app/users/[id]/page.tsx",
      "export default function User() { return null; } export function beforeLoad() {}",
    );
    writeAppFile(
      "src/app/components/button.tsx",
      "export default function Button() { return null; }",
    );
    writeAppFile("src/app/_private/page.tsx", "export default function Private() { return null; }");
    writeAppFile("src/app/example.test.tsx", "export default function TestPage() { return null; }");

    const source = [
      'import { "toFileRouter" as appRoutes } from "vynn-router";',
      'export const routes = appRoutes("./app");',
    ].join("\n");
    const watchedFiles: string[] = [];

    const transformed = transformFileRouterCalls(
      source,
      resolve(root, "src", "routes.ts"),
      root,
      (filePath) => watchedFiles.push(filePath),
    );

    expect(transformed).not.toBeNull();
    expect(transformed).toContain(
      'appRoutes("/src/app", import.meta.glob(["/src/app/**/{page,layout,not-found}.{js,jsx,ts,tsx,mjs,mts}"',
    );
    expect(transformed).toContain(
      '"!/src/app/**/_*/**/{page,layout,not-found}.{js,jsx,ts,tsx,mjs,mts}"',
    );
    expect(transformed).toContain('"path":"/src/app/page.tsx","kind":"page","beforeLoad":false');
    expect(transformed).toContain('"path":"/src/app/layout.tsx","kind":"layout","beforeLoad":true');
    expect(transformed).toContain(
      '"path":"/src/app/not-found.tsx","kind":"not-found","beforeLoad":false',
    );
    expect(transformed).toContain(
      '"path":"/src/app/blog/not-found.tsx","kind":"not-found","beforeLoad":false',
    );
    expect(transformed).toContain(
      '"path":"/src/app/about/page.tsx","kind":"page","beforeLoad":true,"search":true',
    );
    expect(transformed).toContain(
      '"path":"/src/app/users/[id]/page.tsx","kind":"page","beforeLoad":true,"search":false',
    );
    expect(transformed).not.toContain("_private");
    expect(transformed).not.toContain("components/button");
    expect(transformed).not.toContain("example.test");
    expect(watchedFiles).toContain(resolve(root, "src", "app", "page.tsx"));
    expect(watchedFiles).toContain(resolve(root, "src", "app", "about", "page.tsx"));
    expect(watchedFiles).toContain(resolve(root, "src", "app", "not-found.tsx"));
    expect(watchedFiles).toContain(resolve(root, "src", "app", "blog", "not-found.tsx"));
  });

  it("supports root-absolute app directories", () => {
    const root = createProject();
    writeAppFile("src/app/page.tsx", "export default function Home() { return null; }");

    const transformed = transformFileRouterCalls(
      'import { toFileRouter } from "vynn-router"; const routes = toFileRouter("/src/app");',
      resolve(root, "src", "routes.ts"),
      root,
    );

    expect(transformed).toContain(
      'toFileRouter("/src/app", import.meta.glob(["/src/app/**/{page,layout,not-found}.',
    );
  });

  it("requires a static directory string", () => {
    const root = createProject();
    const source =
      'import { toFileRouter } from "vynn-router"; const routes = toFileRouter(getAppDirectory());';

    expect(() => transformFileRouterCalls(source, resolve(root, "src", "routes.ts"), root)).toThrow(
      "directory must be a string literal",
    );
  });

  it("rejects unsupported parallel route folders", () => {
    const root = createProject();
    writeAppFile("src/app/@modal/page.tsx", "export default function Modal() { return null; }");

    const source =
      'import { toFileRouter } from "vynn-router"; const routes = toFileRouter("/src/app");';

    expect(() => transformFileRouterCalls(source, resolve(root, "src", "routes.ts"), root)).toThrow(
      "Parallel route slots are not supported yet",
    );
  });

  it("rejects unsupported intercepting route folders", () => {
    const root = createProject();
    writeAppFile("src/app/(.)photo/page.tsx", "export default function Photo() { return null; }");

    const source =
      'import { toFileRouter } from "vynn-router"; const routes = toFileRouter("/src/app");';

    expect(() => transformFileRouterCalls(source, resolve(root, "src", "routes.ts"), root)).toThrow(
      "Intercepting route folders are not supported yet",
    );
  });

  it("requires page and layout files to have a default export", () => {
    const root = createProject();
    writeAppFile("src/app/page.tsx", "export const page = true;");

    const source =
      'import { toFileRouter } from "vynn-router"; const routes = toFileRouter("/src/app");';

    expect(() => transformFileRouterCalls(source, resolve(root, "src", "routes.ts"), root)).toThrow(
      "must have a default component export",
    );
  });

  it("requires exactly one static directory argument", () => {
    const root = createProject();
    const importer = resolve(root, "src", "routes.ts");

    for (const source of [
      'import { toFileRouter } from "vynn-router"; toFileRouter();',
      'import { toFileRouter } from "vynn-router"; toFileRouter("./app", "./other");',
    ]) {
      expect(() => transformFileRouterCalls(source, importer, root)).toThrow(
        "toFileRouter() expects exactly one static directory string",
      );
    }

    expect(() =>
      transformFileRouterCalls(
        'import { toFileRouter } from "vynn-router"; toFileRouter(appDirectory);',
        importer,
        root,
      ),
    ).toThrow("directory must be a string literal");
  });

  it("rejects app directories that do not exist or escape the project root", () => {
    const root = createProject();
    const importer = resolve(root, "src", "routes.ts");
    const importSource = (directory: string) =>
      `import { toFileRouter } from "vynn-router"; toFileRouter(${JSON.stringify(directory)});`;

    expect(() => transformFileRouterCalls(importSource("./missing"), importer, root)).toThrow(
      "App directory does not exist",
    );
    expect(() => transformFileRouterCalls(importSource("../../outside"), importer, root)).toThrow(
      "must be inside the Vite project root",
    );
  });

  it("ignores unrelated router imports and unbound function names", () => {
    const root = createProject();
    const source = 'import { createRouter } from "vynn-router"; createRouter({ routes: [] });';

    expect(transformFileRouterCalls(source, resolve(root, "src", "routes.ts"), root)).toBeNull();
  });
});


describe("Vynn file-router Vite hooks", () => {
  it("transforms route modules, watches discovered files, and invalidates importers on route updates", () => {
    const root = createProject();
    const page = resolve(root, "src", "app", "page.tsx");
    writeAppFile("src/app/page.tsx", "export default function Home() {}");

    const plugin = vynnFileRouterPlugin();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root });

    const watchedFiles: string[] = [];
    // Vite normalizes module IDs to forward slashes on every platform.
    const importer = resolve(root, "src", "routes.ts").replaceAll("\\", "/");
    const transformedModule = { id: importer };
    const transform = plugin.transform as (
      this: { addWatchFile(file: string): void },
      source: string,
      id: string,
    ) => { code: string; map: null } | null;

    const result = transform.call(
      { addWatchFile: (file) => watchedFiles.push(file) },
      'import { toFileRouter } from "vynn-router"; export const routes = toFileRouter("./app");',
      transformedModule.id,
    );

    expect(result?.code).toContain('toFileRouter("/src/app"');
    expect(watchedFiles).toContain(page);

    const invalidated: unknown[] = [];
    const routeModules = plugin.handleHotUpdate as (context: {
      file: string;
      modules: unknown[];
      server: {
        moduleGraph: {
          getModuleById(id: string): unknown;
          invalidateModule(module: unknown): void;
        };
      };
    }) => unknown;

    const updated = routeModules.call(plugin, {
      file: page,
      modules: [],
      server: {
        moduleGraph: {
          getModuleById: (id) => (id === transformedModule.id ? transformedModule : undefined),
          invalidateModule: (module) => invalidated.push(module),
        },
      },
    });

    expect(updated).toEqual([transformedModule]);
    expect(invalidated).toEqual([transformedModule]);
  });

  it("ignores unsupported importers and removes stale route-importer tracking", () => {
    const root = createProject();
    const plugin = vynnFileRouterPlugin();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root });

    const transform = plugin.transform as (
      this: { addWatchFile(): void },
      source: string,
      id: string,
    ) => { code: string; map: null } | null;

    expect(
      transform.call({ addWatchFile() {} }, "toFileRouter", "\\0virtual:routes.ts"),
    ).toBeNull();
    expect(
      transform.call(
        { addWatchFile() {} },
        'import { toFileRouter } from "vynn-router"; toFileRouter("./app");',
        "/project/node_modules/routes.ts",
      ),
    ).toBeNull();

    const importer = resolve(root, "src", "routes.ts");
    transform.call(
      { addWatchFile() {} },
      'import { toFileRouter } from "vynn-router"; toFileRouter("./app");',
      importer,
    );
    transform.call({ addWatchFile() {} }, "export const value = 1;", importer);

    const routeModules = plugin.handleHotUpdate as (context: {
      file: string;
      modules: unknown[];
      server: { moduleGraph: { getModuleById(id: string): unknown; invalidateModule(): void } };
    }) => unknown;

    expect(
      routeModules.call(plugin, {
        file: resolve(root, "src", "app", "page.tsx"),
        modules: [],
        server: {
          moduleGraph: { getModuleById: () => undefined, invalidateModule() {} },
        },
      }),
    ).toBeUndefined();
  });

  it("leaves unrelated file updates to Vite", () => {
    const root = createProject();
    const plugin = vynnFileRouterPlugin();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root });

    const routeModules = plugin.handleHotUpdate as (context: {
      file: string;
      modules: unknown[];
      server: { moduleGraph: { getModuleById(): unknown; invalidateModule(): void } };
    }) => unknown;

    const modules = [{}];
    expect(
      routeModules.call(plugin, {
        file: resolve(root, "src", "app", "page.tsx"),
        modules,
        server: {
          moduleGraph: { getModuleById: () => undefined, invalidateModule() {} },
        },
      }),
    ).toBeUndefined();
  });
});


describe("additional file-router import and HMR edge cases", () => {
  it("filters route imports by module source and imported specifier kind", () => {
    const root = createProject();
    writeAppFile("src/app/page.tsx", "export default function Home() {}");

    const source = [
      'import * as Router from "vynn-router";',
      'import { toFileRouter as unrelated } from "./other-router";',
      'import { toFileRouter as appRoutes } from "vynn-router";',
      'export const routes = appRoutes("./app");',
    ].join("\\n");

    const transformed = transformFileRouterCalls(
      source,
      resolve(root, "src", "routes.ts"),
      root,
    );

    expect(transformed).toContain('appRoutes("/src/app", import.meta.glob');
    expect(transformed).not.toContain('unrelated("/src/app"');
  });

  it("ignores non-script modules and route changes outside tracked app directories", () => {
    const root = createProject();
    writeAppFile("src/app/page.tsx", "export default function Home() {}");
    const plugin = vynnFileRouterPlugin();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved.call(plugin, { root });

    const transform = plugin.transform as (
      this: { addWatchFile(file: string): void },
      source: string,
      id: string,
    ) => { code: string; map: null } | null;

    expect(
      transform.call({ addWatchFile() {} }, "toFileRouter", resolve(root, "src", "styles.css")),
    ).toBeNull();

    const importer = resolve(root, "src", "routes.ts").replaceAll("\\\\", "/");
    transform.call(
      { addWatchFile() {} },
      'import { toFileRouter } from "vynn-router"; toFileRouter("./app");',
      importer,
    );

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

    const getModuleById = vi.fn(() => undefined);
    expect(handleHotUpdate.call(plugin, {
      file: resolve(root, "src", "other.ts"),
      modules: [],
      server: { moduleGraph: { getModuleById, invalidateModule: vi.fn() } },
    })).toBeUndefined();
    expect(getModuleById).not.toHaveBeenCalled();

    expect(handleHotUpdate.call(plugin, {
      file: resolve(root, "src", "app", "page.tsx"),
      modules: [],
      server: { moduleGraph: { getModuleById, invalidateModule: vi.fn() } },
    })).toBeUndefined();
    expect(getModuleById).toHaveBeenCalledWith(importer);
  });
});
