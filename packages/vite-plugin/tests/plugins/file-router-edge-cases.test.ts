import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { transformFileRouterCalls, vynnFileRouterPlugin } from "../../src/plugins/file-router";

let root = "";

afterEach(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true });
    root = "";
  }
});

function createProject(): string {
  root = mkdtempSync(join(tmpdir(), "vynn-file-router-edge-"));
  mkdirSync(join(root, "src", "app"), { recursive: true });
  return root;
}

function writeFile(path: string, source: string): void {
  const absolute = join(root, path);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, source, "utf8");
}

describe("Vynn file-router discovery edge cases", () => {
  it("reads route metadata from named export specifiers", () => {
    const project = createProject();
    writeFile(
      "src/app/page.tsx",
      [
        "function Page() { return null; }",
        "const loadRoute = () => undefined;",
        "const routeSearch = {};",
        "export { Page as default, loadRoute as beforeLoad, routeSearch as search };",
      ].join("\n"),
    );

    const output = transformFileRouterCalls(
      'import { toFileRouter } from "vynn-router"; export const routes = toFileRouter("./app");',
      resolve(project, "src", "routes.ts"),
      project,
    );

    expect(output).toContain(
      '"path":"/src/app/page.tsx","kind":"page","beforeLoad":true,"search":true',
    );
  });

  it("supports an absolute app directory inside the Vite project root", () => {
    const project = createProject();
    writeFile("src/app/page.tsx", "export default function Home() { return null; }");
    const absoluteDirectory = JSON.stringify(resolve(project, "src", "app"));
    const source =
      'import { toFileRouter } from "vynn-router"; toFileRouter(' + absoluteDirectory + ");";

    const output = transformFileRouterCalls(source, resolve(project, "src", "routes.ts"), project);

    expect(output).toContain('toFileRouter("/src/app"');
  });

  it("includes supported module extensions but excludes declarations and unrelated files", () => {
    const project = createProject();
    writeFile("src/app/page.mjs", "export default function Home() {}");
    writeFile("src/app/page.d.ts", "export default function TypesOnly(): void;");
    writeFile("src/app/page.cjs", "module.exports = function Home() {};");
    writeFile("src/app/readme.ts", "export default 1;");
    writeFile("src/app/.private/page.tsx", "export default function Hidden() {}");
    writeFile("src/app/_private/page.tsx", "export default function Internal() {}");

    const output = transformFileRouterCalls(
      'import { toFileRouter } from "vynn-router"; toFileRouter("./app");',
      resolve(project, "src", "routes.ts"),
      project,
    );

    expect(output).toContain('"path":"/src/app/page.mjs","kind":"page"');
    expect(output).not.toContain("page.d.ts");
    expect(output).not.toContain("page.cjs");
    expect(output).not.toContain(".private");
    expect(output).not.toContain("_private");
  });

  it("rewrites multiple aliased toFileRouter imports and tracks each app directory", () => {
    const project = createProject();
    writeFile("src/app/page.tsx", "export default function Home() {}");
    writeFile("src/admin/page.ts", "export default function Admin() {}");

    const tracked: string[] = [];
    const output = transformFileRouterCalls(
      [
        'import { toFileRouter as appRoutes } from "vynn-router";',
        'import { toFileRouter as adminRoutes } from "vynn-router";',
        'const app = appRoutes("./app");',
        'const admin = adminRoutes("./admin");',
      ].join("\n"),
      resolve(project, "src", "routes.ts"),
      project,
      undefined,
      (directory) => tracked.push(directory),
    );

    expect(output).toContain('appRoutes("/src/app"');
    expect(output).toContain('adminRoutes("/src/admin"');
    expect(tracked).toEqual([resolve(project, "src", "app"), resolve(project, "src", "admin")]);
  });

  it("ignores calls made through local aliases that are not imported callees", () => {
    const project = createProject();
    const output = transformFileRouterCalls(
      'import { toFileRouter } from "vynn-router"; const routesFromFiles = toFileRouter; routesFromFiles("./app");',
      resolve(project, "src", "routes.ts"),
      project,
    );

    expect(output).toBeNull();
  });

  it("strips query strings before applying the script extension filter", () => {
    const project = createProject();
    writeFile("src/app/page.tsx", "export default function Home() {}");

    const plugin = vynnFileRouterPlugin();
    (plugin.configResolved as (config: { root: string }) => void).call(plugin, { root: project });
    const transform = plugin.transform as (
      this: { addWatchFile(file: string): void },
      source: string,
      id: string,
    ) => { code: string; map: null } | null;
    const watched: string[] = [];

    const result = transform.call(
      { addWatchFile: (file) => watched.push(file) },
      'import { toFileRouter } from "vynn-router"; export const routes = toFileRouter("./app");',
      resolve(project, "src", "routes.ts") + "?v=1",
    );

    expect(result?.code).toContain('toFileRouter("/src/app"');
    expect(watched).toContain(resolve(project, "src", "app", "page.tsx"));
  });
});
