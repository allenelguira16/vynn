import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "rolldown";

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const tsconfig = resolve(packageRoot, "tsconfig.json");
const input = {
  index: "src/index.ts",
  "context/owner-context": "src/context/owner-context.ts",
  "context/owner-context-scope": "src/context/owner-context-scope.ts",
  "context/owner-context-store": "src/context/owner-context-store.ts",
  "context/async-boundary": "src/context/async-boundary.ts",
  "context/error-boundary": "src/context/error-boundary.ts",
  "life-cycle/on-mount": "src/life-cycle/on-mount.ts",
  "life-cycle/on-destroy": "src/life-cycle/on-destroy.ts",
  "life-cycle/owner-scope": "src/life-cycle/owner-scope.ts",
  "resource/registry": "src/resource/registry.ts",
  "internal/render-slot": "src/render/render-slot.ts",
  "context/create-context": "src/context/create-context.ts",
  environment: "src/environment.ts",
  constants: "src/constants.ts",
};

export default defineConfig([
  {
    cwd: packageRoot,
    input,
    platform: "neutral",
    tsconfig,
    external: (id: string) =>
      nodeBuiltins.has(id) || id.startsWith("@vynn/reactivity"),
    preserveEntrySignatures: "strict",
    output: {
      dir: resolve(packageRoot, "dist"),
      format: "es",
      sourcemap: true,
      preserveModules: true,
      preserveModulesRoot: "src",
      cleanDir: true,
      entryFileNames: "[name].js",
      chunkFileNames: "chunks/[name]-[hash].js",
    },
  },
  {
    cwd: packageRoot,
    input,
    platform: "neutral",
    tsconfig,
    external: (id: string) =>
      nodeBuiltins.has(id) || id.startsWith("@vynn/reactivity"),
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
      cleanDir: false,
    },
  },
]);
