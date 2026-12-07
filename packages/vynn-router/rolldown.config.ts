import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "rolldown";

import { vynnOxcPlugin } from "../vite-plugin/src/plugins/jsx-transpiler.ts";

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

const packageRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig([
  {
  cwd: packageRoot,
  input: {
    index: "src/index.tsx",
  },
  platform: "neutral",
  tsconfig: resolve(packageRoot, "tsconfig.json"),
  external: (id) => nodeBuiltins.has(id) || id === "vynn" || id.startsWith("vynn/"),
  plugins: [vynnOxcPlugin()],
  transform: {
    target: "es2022",
    define: {
      "import.meta.env.DEV": "false",
    },
  },
  preserveEntrySignatures: "strict",
  output: {
    dir: resolve(packageRoot, "dist"),
    format: "es",
    entryFileNames: "[name].js",
    chunkFileNames: "chunks/[name]-[hash].js",
    assetFileNames: "assets/[name]-[hash][extname]",
    sourcemap: true,
    cleanDir: true,
  },
  },
  {
    cwd: packageRoot,
    input: {
      index: "src/index.tsx",

    },
    platform: "neutral",
    external: (id: string) =>
      nodeBuiltins.has(id) || id === "vynn" || id.startsWith("vynn/"),
    plugins: [
      dts({
        generator: "tsgo",
        dtsOnly: true,
        tsconfig: resolve(packageRoot, "tsconfig.json"),
        tsgo: {
          moduleUrl: import.meta.resolve("typescript"),
        },
      }),
    ],
    output: {
      dir: resolve(packageRoot, "dist/types"),
      format: "es",
      entryFileNames: "[name].d.ts",
      // The preceding JavaScript build already cleans the parent dist directory.
      cleanDir: false,
    },
  }
]);
