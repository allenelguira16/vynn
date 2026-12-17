import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "rolldown";

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);
const externalPackages = [
  "@typescript-eslint/types",
  "entities",
  "esrap",
  "oxc-parser",
  "@vynn/render",
];
const isPackage = (id: string, name: string): boolean =>
  id === name || id.startsWith(`${name}/`);

const packageRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig([
  {
  cwd: packageRoot,
  input: {
    index: "src/index.ts",
    "server-functions/index": "src/server-functions/index.ts",
  },
  platform: "neutral",
  tsconfig: resolve(packageRoot, "tsconfig.json"),
  external: (id) =>
    nodeBuiltins.has(id) || externalPackages.some((name) => isPackage(id, name)),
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
      index: "src/index.ts",
      "server-functions/index": "src/server-functions/index.ts",

    },
    platform: "neutral",
    external: (id: string) =>
      nodeBuiltins.has(id) || externalPackages.some((name) => isPackage(id, name)),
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
