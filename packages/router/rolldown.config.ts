import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "rolldown";

import type { Plugin, Rolldown } from "vite";
import { transformVynnOxcWithMap, type VynnCompilerOptions } from "@vynn/compiler";

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const tsconfig = resolve(packageRoot, "tsconfig.json");
const input = { index: "src/index.tsx" };


function vynnOxcPlugin(options: VynnCompilerOptions = {}): Plugin {
  return {
    name: "@vynn/router:jsx",
    enforce: "pre",
    transform(source, id) {
      if (id.includes("node_modules") || id.startsWith("\\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\\.(?:[cm]?[jt]sx?)$/i.test(cleanId)) return null;
      if (!source.includes("<")) return null;

      const result = transformVynnOxcWithMap(source, cleanId, options);
      return {
        code: result.code,
        map: result.map as Rolldown.SourceMapInput | null,
      };
    },
  };
}

const common = {
  cwd: packageRoot,
  input,
  platform: "neutral" as const,
  tsconfig,
  external: (id: string) =>
    nodeBuiltins.has(id) ||
    id === "vynn" ||
    id.startsWith("vynn/") ||
    id === "@vynn/render" ||
    id.startsWith("@vynn/render/") ||
    id === "@vynn/server" ||
    id.startsWith("@vynn/server/"),
  preserveEntrySignatures: "strict" as const,
};

function createRuntimeBuild(ssr: boolean) {
  return {
    ...common,
    plugins: [vynnOxcPlugin()],
    transform: {
      target: "es2022",
      define: {
        "import.meta.env.DEV": "false",
        "import.meta.env.SSR": ssr ? "true" : "false",
      },
    },
    output: {
      dir: resolve(packageRoot, ssr ? "dist/server" : "dist/client"),
      format: "es" as const,
      entryFileNames: "index.js",
      chunkFileNames: "chunks/[name]-[hash].js",
      assetFileNames: "assets/[name]-[hash][extname]",
      sourcemap: true,
      cleanDir: true,
    },
  };
}

export default defineConfig([
  // The router selects its environment-specific entry through package exports.
  createRuntimeBuild(false),
  createRuntimeBuild(true),

  {
    cwd: packageRoot,
    input,
    platform: "neutral",
    external: (id: string) =>
      nodeBuiltins.has(id) ||
      id === "vynn" ||
      id.startsWith("vynn/") ||
      id === "@vynn/render" ||
      id.startsWith("@vynn/render/") ||
      id === "@vynn/server" ||
      id.startsWith("@vynn/server/"),
    plugins: [
      dts({
        generator: "tsgo",
        dtsOnly: true,
        tsconfig,
        tsgo: {
          moduleUrl: import.meta.resolve("typescript"),
        },
      }),
    ],
    output: {
      dir: resolve(packageRoot, "dist/types"),
      format: "es",
      entryFileNames: "[name].d.ts",
      // The JavaScript builds already clean their individual output directories.
      cleanDir: false,
    },
  },
]);
