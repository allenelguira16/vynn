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
const devDist = resolve(packageRoot, "dist/dev");
const entryPaths = [
  "index",
  "reactivity/index",
  "reactivity/async/generator",
  "reactivity/async/not-ready-error",
  "reactivity/async/pending-error",
  "reactivity/async/pending",
  "reactivity/async/resolve",
  "reactivity/async/resource",
  "reactivity/computed",
  "reactivity/effect",
  "reactivity/graph",
  "reactivity/ref",
  "reactivity/state",
  "reactivity/store",
  "life-cycle/index",
  "life-cycle/on-destroy",
  "life-cycle/on-mount",
  "life-cycle/owner-context-scope",
  "life-cycle/owner-execution",
  "life-cycle/owner-scope",
  "life-cycle/owner",
  "context/owner-context",
  "resource/registry",
  "resource/fake-async",
  "resource/hydration",
  "components/lazy-metadata",
  "const",
  "runtime-integration"
];
const entries: Record<string, string> = Object.fromEntries(
  entryPaths.map((name) => [name, `src/${name}.ts`]),
);

const common = {
  cwd: packageRoot,
  platform: "neutral" as const,
  tsconfig,
  external: (id: string) => nodeBuiltins.has(id),
  preserveEntrySignatures: "strict" as const,
};

function createBuild(development: boolean, server: boolean) {
  const target = server ? "server" : "client";
  return {
    ...common,
    input: entries,
    transform: {
      target: "es2022",
      define: {
        "import.meta.env.DEV": development ? "true" : "false",
        "import.meta.env.SSR": server ? "true" : "false",
      },
    },
    output: {
      dir: resolve(
        development ? devDist : resolve(packageRoot, "dist"),
        target,
      ),
      format: "es" as const,
      sourcemap: true,
      preserveModules: true,
      preserveModulesRoot: "src",
      cleanDir: true,
      entryFileNames: "[name].js",
      chunkFileNames: "chunks/[name]-[hash].js",
      assetFileNames: "assets/[name]-[hash][extname]",
    },
  };
}

export default defineConfig([
  createBuild(false, false),
  createBuild(false, true),
  createBuild(true, false),
  createBuild(true, true),
  {
    cwd: packageRoot,
    input: entries,
    platform: "neutral",
    external: (id: string) => nodeBuiltins.has(id),
    plugins: [
      dts({
        generator: "tsgo",
        dtsOnly: true,
        tsconfig,
        tsgo: { moduleUrl: import.meta.resolve("typescript") },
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
