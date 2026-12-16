import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "rolldown";

import { transformVynnOxcWithMap } from "@vynn/compiler";

const vynnOxcPlugin = {
  name: "@vynn/router-jsx",
  transform(source: string, id: string) {
    const filename = id.split("?", 1)[0] || id;
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(filename) || !source.includes("<")) return null;
    const result = transformVynnOxcWithMap(source, filename);
    return { code: result.code, map: result.map as never };
  },
};

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const tsconfig = resolve(packageRoot, "tsconfig.json");
const input = { index: "src/index.tsx" };

const externalPackages = [
  "vynn-rewrite",
  "@vynn/reactivity",
  "@vynn/render",
  "@vynn/server",
];
const isExternalPackage = (id: string): boolean =>
  externalPackages.some((name) => id === name || id.startsWith(name + "/"));

const common = {
  cwd: packageRoot,
  input,
  platform: "neutral" as const,
  tsconfig,
  external: (id: string) => nodeBuiltins.has(id) || isExternalPackage(id),
  preserveEntrySignatures: "strict" as const,
};

function createRuntimeBuild(ssr: boolean) {
  return {
    ...common,
    plugins: [vynnOxcPlugin],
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
    external: (id: string) => nodeBuiltins.has(id) || isExternalPackage(id),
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
