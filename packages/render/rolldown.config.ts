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
  "render/$attr",
  "render/$cache",
  "render/$cmpnt",
  "render/$cmpnt.util",
  "render/$for",
  "render/$if",
  "render/$insert",
  "render/$nodes",
  "render/$on",
  "render/$scope",
  "render/$spread",
  "render/$template",
  "render/$text",
  "render/attribute-name",
  "render/index",
  "render/namespace",
  "render/render-mode",
  "render/resolve-node",
  "render/safe-url",
  "render/title-text-context",
  "const",
  "client/hydration-runtime",
  "dom/internal-range",
  "utils/memo",
  "runtime-integration",
  "context/error-boundary",
  "context/owner-context",
  "life-cycle/owner",
  "life-cycle/owner-scope",
  "reactivity/effect",
  "reactivity/computed",
  "reactivity/graph",
  "reactivity/state",
  "reactivity/ref",
  "reactivity/async/not-ready-error",
  "types/jsx",
  "jsx-runtime"
];
const entries: Record<string,string> = Object.fromEntries(
  entryPaths.map((name) => [name, `src/${name}.ts`]),
);

const common = {
  cwd: packageRoot,
  platform: "neutral" as const,
  tsconfig,
  external: (id: string) =>
    nodeBuiltins.has(id) ||
    id === "@vynn/reactivity" ||
    id.startsWith("@vynn/reactivity/"),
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
      dir: resolve(development ? devDist : resolve(packageRoot,"dist"), target),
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
  createBuild(false,false),
  createBuild(true,false),
  createBuild(false,true),
  createBuild(true,true),
  {
    cwd: packageRoot,
    input: entries,
    platform: "neutral",
    external: common.external,
    plugins: [
      dts({
        generator: "tsgo",
        dtsOnly: true,
        tsconfig,
        tsgo: { moduleUrl: import.meta.resolve("typescript") },
      }),
    ],
    output: {
      dir: resolve(packageRoot,"dist/types"),
      format: "es",
      entryFileNames: "[name].d.ts",
      cleanDir: false,
    },
  },
]);
