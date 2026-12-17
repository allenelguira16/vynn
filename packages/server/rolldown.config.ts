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
const entries = {
  index: "src/index.ts",
  "server/node": "src/server/node.ts",
  "server/response": "src/server/response.ts",
};
const common = {
  cwd: packageRoot,
  platform: "neutral" as const,
  tsconfig,
  external: (id: string) =>
    nodeBuiltins.has(id) ||
    id === "@vynn/render" || id.startsWith("@vynn/render/") ||
    id === "@vynn/reactivity" || id.startsWith("@vynn/reactivity/") ||
    id === "@vynn/server-function" || id.startsWith("@vynn/server-function/"),
  preserveEntrySignatures: "strict" as const,
};

function createBuild(development: boolean) {
  return {
    ...common,
    input: entries,
    transform: {
      target: "es2022",
      define: {
        "import.meta.env.DEV": development ? "true" : "false",
        "import.meta.env.SSR": "true",
      },
    },
    output: {
      dir: resolve(development ? devDist : resolve(packageRoot, "dist"), "server"),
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
  createBuild(false),
  createBuild(true),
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
      dir: resolve(packageRoot, "dist/types"),
      format: "es",
      entryFileNames: "[name].d.ts",
      cleanDir: false,
    },
  },
]);
