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
  "reactivity/graph": "src/reactivity/graph.ts",
  "life-cycle/owner": "src/life-cycle/owner.ts",
  "life-cycle/owner-execution": "src/life-cycle/owner-execution.ts",
  "reactivity/ref": "src/reactivity/ref.ts",
  "reactivity/async/resource": "src/reactivity/async/resource.ts",
  "reactivity/async/generator": "src/reactivity/async/generator.ts",
  "reactivity/async/not-ready-error": "src/reactivity/async/not-ready-error.ts",
  integrations: "src/integrations.ts",
  "reactivity/state": "src/reactivity/state.ts",
  "reactivity/computed": "src/reactivity/computed.ts",
  "reactivity/effect": "src/reactivity/effect.ts",
  "reactivity/store": "src/reactivity/store.ts",
  "reactivity/lazy-metadata": "src/reactivity/lazy-metadata.ts",
  "reactivity/async/pending": "src/reactivity/async/pending.ts",
  "reactivity/async/pending-error": "src/reactivity/async/pending-error.ts",
  "reactivity/async/resolve": "src/reactivity/async/resolve.ts",
};

export default defineConfig([
  {
    cwd: packageRoot,
    input,
    platform: "neutral",
    tsconfig,
    external: (id: string) => nodeBuiltins.has(id),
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
    external: (id: string) => nodeBuiltins.has(id),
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
