import { readdir, readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

import type { Plugin, Rolldown } from "vite";

import {
  analyzeVynnCompanionImports,
  transformVynnOxcWithMap,
  type VynnCompilerOptions,
} from "@vynn/compiler";

export type VynnOxcPluginOptions = VynnCompilerOptions & {
  /** Set false to disable the transform for matching files. */
  enabled?: boolean;
};

const sourceExtensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const ignoredDirectories = new Set([
  "node_modules",
  ".git",
  ".vite",
  "dist",
  "build",
  "coverage",
  ".output",
  ".next",
  ".turbo",
]);

type ResolvedModule = { id: string; external?: boolean | "absolute" } | null;
type ResolveModule = (
  source: string,
  importer: string,
  options: { skipSelf: true },
) => Promise<ResolvedModule>;

function cleanModuleId(id: string): string {
  return resolve(id.split("?", 1)[0]);
}

/** Checks a path segment rather than a POSIX-only substring. */
export function isNodeModulesPath(id: string): boolean {
  return id.replace(/\\/g, "/").toLowerCase().split("/").includes("node_modules");
}

async function* walkSourceFiles(directory: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name) && !entry.name.startsWith(".")) {
        yield* walkSourceFiles(join(directory, entry.name));
      }
      continue;
    }

    if (
      entry.isFile() &&
      sourceExtensions.has(extname(entry.name).toLowerCase()) &&
      !entry.name.endsWith(".d.ts") &&
      !entry.name.endsWith(".d.mts") &&
      !entry.name.endsWith(".d.cts")
    ) {
      yield join(directory, entry.name);
    }
  }
}

async function collectCompanionExports(
  root: string,
  compilerOptions: VynnCompilerOptions,
  resolveModule: ResolveModule,
): Promise<Map<string, Set<string>>> {
  const companionExportsByModule = new Map<string, Set<string>>();
  if (compilerOptions.useFor === false) return companionExportsByModule;

  const pending = new Set<string>();
  const analyzed = new Set<string>();
  for await (const file of walkSourceFiles(root)) pending.add(file);

  while (pending.size > 0) {
    const file = pending.values().next().value as string;
    pending.delete(file);
    const normalizedFile = cleanModuleId(file);
    if (analyzed.has(normalizedFile)) continue;
    analyzed.add(normalizedFile);

    let source: string;
    try {
      source = await readFile(normalizedFile, "utf8");
    } catch {
      continue;
    }
    if (!source.includes("<")) continue;

    let requests: Array<{ source: string; importedName: string }>;
    try {
      requests = analyzeVynnCompanionImports(source, normalizedFile, compilerOptions);
    } catch {
      // Unreferenced source files are outside Vite's transform graph. If one is
      // actually imported, its normal transform will surface the compiler error.
      continue;
    }

    for (const request of requests) {
      const resolved = await resolveModule(request.source, normalizedFile, { skipSelf: true });
      if (!resolved || resolved.external || resolved.id.startsWith("\0")) continue;

      const providerId = cleanModuleId(resolved.id);
      let requested = companionExportsByModule.get(providerId);
      if (!requested) {
        requested = new Set<string>();
        companionExportsByModule.set(providerId, requested);
      }
      requested.add(request.importedName);

      if (
        !isNodeModulesPath(providerId) &&
        sourceExtensions.has(extname(providerId).toLowerCase()) &&
        !providerId.endsWith(".d.ts") &&
        !providerId.endsWith(".d.mts") &&
        !providerId.endsWith(".d.cts")
      ) {
        pending.add(providerId);
      }
    }
  }

  return companionExportsByModule;
}

/**
 * Vite adapter for the build-tool-independent Vynn JSX compiler.
 *
 * Companion requests are collected in a project prepass so provider modules
 * do not depend on importer transform order or shared-dependency caching.
 */
export function vynnOxcPlugin(options: VynnOxcPluginOptions = {}): Plugin {
  const { enabled, ...compilerOptions } = options;
  let root = process.cwd();
  const companionExportsByModule = new Map<string, Set<string>>();
  let resolveModule: ResolveModule | undefined;
  let companionRefreshRevision = 0;

  const refreshCompanionExports = async (resolveModule: ResolveModule): Promise<void> => {
    const revision = ++companionRefreshRevision;
    const collected = await collectCompanionExports(root, compilerOptions, resolveModule);

    // HMR updates can overlap while Vite resolves imports. An older scan must
    // never replace a newer module-to-companion snapshot when it finishes late.
    if (revision !== companionRefreshRevision) return;

    companionExportsByModule.clear();
    for (const [id, names] of collected) companionExportsByModule.set(id, names);
  };

  return {
    name: "vynn-jsx-transpiler",
    enforce: "pre",

    configResolved(config) {
      root = config.root;
    },

    async buildStart() {
      companionExportsByModule.clear();
      if (enabled === false) return;
      resolveModule = (this as unknown as {
        resolve: ResolveModule;
      }).resolve.bind(this);
      await refreshCompanionExports(resolveModule);
    },

    async handleHotUpdate({ server, modules }) {
      if (enabled === false || !resolveModule) return;
      const previous = new Map<string, Set<string>>(
        [...companionExportsByModule].map(([id, names]) => [id, new Set(names)] as const),
      );

      await refreshCompanionExports(resolveModule);

      const changedIds = new Set([...previous.keys(), ...companionExportsByModule.keys()]);
      const invalidatedModules: typeof modules = [];
      for (const id of changedIds) {
        const before = previous.get(id) ?? new Set<string>();
        const after = companionExportsByModule.get(id) ?? new Set<string>();
        if (before.size === after.size && [...before].every((name) => after.has(name))) continue;

        const module = server.moduleGraph.getModuleById(id);
        if (module) {
          server.moduleGraph.invalidateModule(module);
          invalidatedModules.push(module);
        }
      }

      return invalidatedModules.length > 0
        ? [...new Set([...modules, ...invalidatedModules])]
        : undefined;
    },

    transform(source, id) {
      if (enabled === false) return null;
      if (isNodeModulesPath(id) || id.startsWith("\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\.(?:[cm]?[jt]sx?)$/i.test(cleanId)) return null;
      if (!source.includes("<")) return null;

      const requested = companionExportsByModule.get(cleanModuleId(cleanId));
      const result = transformVynnOxcWithMap(source, cleanId, {
        ...compilerOptions,
        forCompanionExports: requested ? [...requested] : [],
      });
      return {
        code: result.code,
        map: result.map as Rolldown.SourceMapInput | null,
      };
    },
  };
}
