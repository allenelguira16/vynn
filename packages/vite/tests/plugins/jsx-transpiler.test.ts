import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import vynn from "../../src/index.ts";
import { isNodeModulesPath, vynnOxcPlugin } from "../../src/plugins/jsx-transpiler.ts";

describe("Vynn Vite JSX adapter", () => {
  it("detects dependency paths across Windows and POSIX separators", () => {
    expect(isNodeModulesPath("/project/node_modules/pkg/index.ts")).toBe(true);
    expect(isNodeModulesPath("C:\\project\\node_modules\\pkg\\index.ts")).toBe(true);
    expect(isNodeModulesPath("/project/src/my-node_modules-file.ts")).toBe(false);
  });

  it("returns transformed code and a source map", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    const result = transform.call(
      {} as never,
      "function Page() { return <main>Content</main>; }",
      "/project/src/page.tsx",
    );

    expect(result).toMatchObject({
      code: expect.any(String),
      map: expect.any(Object),
    });
  });

  it("requests only companions used by direct map callbacks across modules", async () => {
    const root = await mkdtemp(join(tmpdir(), "vynn-for-companions-"));
    const sourceDirectory = join(root, "src");
    const providerPath = join(sourceDirectory, "cards.tsx");
    const importerPath = join(sourceDirectory, "page.tsx");
    const detachedPath = join(sourceDirectory, "detached.tsx");
    const providerSource = `export function MemberCard(props) { return <li>{props.name}</li>; }
      export function UnusedCard(props) { return <li>{props.name}</li>; }`;
    const importerSource = `import { MemberCard } from "./cards.tsx";
      export function Page() { return <ul>{members.map(MemberCard)}</ul>; }`;

    try {
      await mkdir(sourceDirectory, { recursive: true });
      await writeFile(providerPath, providerSource);
      await writeFile(importerPath, importerSource);
      await writeFile(detachedPath, "const detached = <main />;");

      const plugin = vynnOxcPlugin();
      const configResolved = plugin.configResolved;
      if (typeof configResolved === "function") {
        configResolved.call({} as never, { root } as never);
      } else if (configResolved) {
        configResolved.handler.call({} as never, { root } as never);
      }

      if (typeof plugin.buildStart !== "function" || typeof plugin.transform !== "function") {
        throw new Error("Expected the JSX plugin to expose buildStart and transform hooks.");
      }

      await plugin.buildStart.call({
        resolve: async (source: string, importer: string) => ({
          id: resolve(dirname(importer), source),
          external: false,
        }),
      } as never);

      const result = plugin.transform.call(
        {} as never,
        providerSource,
        providerPath,
      );

      if (!result || typeof result === "string") {
        throw new Error("Expected the provider module to be transformed.");
      }

      expect(result.code).toContain("__vynn_for_MemberCard");
      expect(result.code).not.toContain("__vynn_for_UnusedCard");

      await writeFile(
        importerPath,
        `import { MemberCard } from "./cards.tsx";
        export function Page() { return <ul>{members.map(() => <MemberCard />)}</ul>; }`,
      );

      const invalidated: object[] = [];
      const providerModule = { id: providerPath };
      const handleHotUpdate = plugin.handleHotUpdate;
      if (typeof handleHotUpdate !== "function") {
        throw new Error("Expected the JSX plugin to expose its HMR hook.");
      }

      const updatedModules = await handleHotUpdate.call(
        {} as never,
        {
          file: importerPath,
          timestamp: Date.now(),
          modules: [],
          read: async () => importerSource,
          server: {
            moduleGraph: {
              getModuleById: (id: string) => id === providerPath ? providerModule : undefined,
              invalidateModule: (module: object) => invalidated.push(module),
            },
          },
        } as never,
      );

      expect(invalidated).toContain(providerModule);
      expect(updatedModules).toContain(providerModule);

      await plugin.buildStart.call({
        resolve: async (source: string, importer: string) => ({
          id: resolve(dirname(importer), source),
          external: false,
        }),
      } as never);

      const inlineResult = plugin.transform.call({} as never, providerSource, providerPath);
      if (!inlineResult || typeof inlineResult === "string") {
        throw new Error("Expected the provider module to be transformed after inline callback analysis.");
      }
      expect(inlineResult.code).not.toContain("__vynn_for_MemberCard");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not let an older companion scan overwrite a newer HMR snapshot", async () => {
    const root = await mkdtemp(join(tmpdir(), "vynn-for-companion-race-"));
    const sourceDirectory = join(root, "src");
    const providerPath = join(sourceDirectory, "cards.tsx");
    const importerPath = join(sourceDirectory, "page.tsx");
    const providerSource = "export function MemberCard(props) { return <li>{props.name}</li>; }";
    const namedCallbackSource = [
      'import { MemberCard } from "./cards.tsx";',
      "export function Page() { return <ul>{members.map(MemberCard)}</ul>; }",
    ].join("\n");
    const inlineCallbackSource = [
      'import { MemberCard } from "./cards.tsx";',
      "export function Page() { return <ul>{members.map(() => <MemberCard />)}</ul>; }",
    ].join("\n");

    let enteredBlockedResolve!: () => void;
    let releaseBlockedResolve!: () => void;
    const blockedResolveEntered = new Promise<void>((resolve) => {
      enteredBlockedResolve = resolve;
    });
    const blockedResolve = new Promise<void>((resolve) => {
      releaseBlockedResolve = resolve;
    });
    let blockNextResolve = false;
    let didBlockResolve = false;

    const resolveModule = async (source: string, importer: string) => {
      if (blockNextResolve && !didBlockResolve) {
        didBlockResolve = true;
        enteredBlockedResolve();
        await blockedResolve;
      }

      return {
        id: resolve(dirname(importer), source),
        external: false,
      };
    };

    try {
      await mkdir(sourceDirectory, { recursive: true });
      await writeFile(providerPath, providerSource);
      await writeFile(importerPath, namedCallbackSource);

      const plugin = vynnOxcPlugin();
      const configResolved = plugin.configResolved;
      if (typeof configResolved === "function") {
        configResolved.call({} as never, { root } as never);
      }

      if (typeof plugin.buildStart !== "function" || typeof plugin.handleHotUpdate !== "function" ||
          typeof plugin.transform !== "function") {
        throw new Error("Expected the JSX plugin to expose its build and HMR hooks.");
      }

      await plugin.buildStart.call({ resolve: resolveModule } as never);

      const handleHotUpdate = plugin.handleHotUpdate;
      const updateContext = {
        file: importerPath,
        timestamp: Date.now(),
        modules: [],
        read: async () => namedCallbackSource,
        server: { moduleGraph: { getModuleById: () => undefined, invalidateModule() {} } },
      };

      blockNextResolve = true;
      const olderUpdate = handleHotUpdate.call({} as never, updateContext as never);
      await blockedResolveEntered;

      // The newer source no longer passes the imported component as a mapper.
      await writeFile(importerPath, inlineCallbackSource);
      await handleHotUpdate.call({} as never, updateContext as never);

      // Let the stale scan finish last. It must not republish its old request.
      releaseBlockedResolve();
      await olderUpdate;

      const transformed = plugin.transform.call({} as never, providerSource, providerPath);
      if (!transformed || typeof transformed === "string") {
        throw new Error("Expected the provider module to be transformed.");
      }
      expect(transformed.code).not.toContain("__vynn_for_MemberCard");
    } finally {
      releaseBlockedResolve();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("ignores dependencies and modules without JSX", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    expect(
      transform.call({} as never, "<main />", "/project/node_modules/lib/index.tsx"),
    ).toBeNull();
    expect(transform.call({} as never, "const value = 1;", "/project/src/value.ts")).toBeNull();
    expect(transform.call({} as never, "<main />", "/project/src/page.json")).toBeNull();
    expect(transform.call({} as never, "<main />", "\0virtual:page.tsx")).toBeNull();
  });
});


describe("Vynn JSX adapter options", () => {
  it("can be disabled without invoking the compiler", () => {
    const plugin = vynnOxcPlugin({ enabled: false });
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    expect(
      transform.call({} as never, "function Page() { return <main />; }", "/project/Page.tsx"),
    ).toBeNull();
  });

  it("transforms JavaScript JSX files and strips query parameters from the filename", () => {
    const plugin = vynnOxcPlugin();
    const transform = plugin.transform;

    if (typeof transform !== "function") {
      throw new Error("Expected the Vynn Oxc plugin to expose a transform hook.");
    }

    const result = transform.call(
      {} as never,
      "function Page() { return <main>Content</main>; }",
      "/project/src/page.jsx?import",
    );

    expect(result?.code).toContain("main");
    expect(result?.map).toBeTruthy();
  });
});


describe("Vynn integrated plugin list mode", () => {
  it("passes useFor false through to the JSX compiler", () => {
    const plugin = vynn({ useFor: false }).find(
      (candidate) => candidate.name === "vynn-jsx-transpiler",
    );
    const transform = plugin?.transform;

    if (!plugin || typeof transform !== "function") {
      throw new Error("Expected the integrated Vynn plugin to expose its JSX transform hook.");
    }

    const result = transform.call(
      {} as never,
      `function Page() {
        return <ul>{items.map((item) => <li>{item.name}</li>)}</ul>;
      }`,
      "/project/src/page.tsx",
    );

    if (!result || typeof result === "string") {
      throw new Error("Expected the JSX transform to return generated code.");
    }

    expect(result.code).toContain("items.map");
    expect(result.code).toContain("_$region");
    expect(result.code).not.toContain("_$for");
  });
});
