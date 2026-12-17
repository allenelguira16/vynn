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

const commonOutput = {
  dir: resolve(packageRoot, "dist"),
  format: "es" as const,
  sourcemap: true,
  preserveModules: true,
  preserveModulesRoot: "src",
};

const internalEntries = {
  "internal/const": "src/const.ts",
  "internal/client/hydration-runtime": "src/client/hydration-runtime.ts",
  "internal/context/error-boundary": "src/context/error-boundary.ts",
  "internal/context/owner-context": "src/context/owner-context.ts",
  "internal/context/ssr-modules": "src/context/ssr-modules.ts",
  "internal/dom/internal-range": "src/dom/internal-range.ts",
  "internal/render/$cmpnt": "src/render/$cmpnt.ts",
  "internal/render/$template": "src/render/$template.ts",
  "internal/render/namespace": "src/render/namespace.ts",
  "internal/render/resolve-node": "src/render/resolve-node.ts",
  "internal/render/attribute-name": "src/render/attribute-name.ts",
  "internal/render/safe-url": "src/render/safe-url.ts",
  "internal/render/render-mode": "src/render/render-mode.ts",
  "internal/resource/hydration": "src/resource/hydration.ts",
  "internal/resource/serialization": "src/resource/serialization.ts",
  "internal/server-functions/constants": "src/server-functions/constants.ts",
  "internal/server-functions/errors": "src/server-functions/errors.ts",
  "internal/server-functions/invocation": "src/server-functions/invocation.ts",
  "internal/server-functions/protocol": "src/server-functions/protocol.ts",
  "internal/server-functions/serialization": "src/server-functions/serialization.ts",
  "internal/utils/escape-html": "src/utils/escape-html.ts"
};

const clientInput = {
  index: "src/index.ts",
  "jsx-runtime": "src/jsx-runtime.ts",
  render: "src/render/index.ts",
  "internal/server-response": "src/context/server-response.ts",
  ...internalEntries,
};

const serverInput = {
  index: "src/index.ts",
  "jsx-runtime": "src/jsx-runtime.ts",
  render: "src/render/index.ts",
  "internal/server-response": "src/context/server-response.ts",
  ...internalEntries,
};

function createClientBuild(development: boolean) {
  return {
    ...common,
    input: clientInput,
    transform: {
      target: "es2022",
      define: {
        "import.meta.env.DEV": development ? "true" : "false",
        "import.meta.env.SSR": "false",
      },
    },
    output: {
      ...commonOutput,
      dir: development ? devDist : commonOutput.dir,
      cleanDir: true,
      entryFileNames: "client/[name].js",
      chunkFileNames: "client/chunks/[name]-[hash].js",
      assetFileNames: "client/assets/[name]-[hash][extname]",
    },
  };
}

function createServerBuild(development: boolean) {
  return {
    ...common,
    input: serverInput,
    transform: {
      target: "es2022",
      define: {
        "import.meta.env.DEV": development ? "true" : "false",
        "import.meta.env.SSR": "true",
      },
    },
    output: {
      ...commonOutput,
      dir: development ? devDist : commonOutput.dir,
      cleanDir: false,
      entryFileNames: "server/[name].js",
      chunkFileNames: "server/chunks/[name]-[hash].js",
      assetFileNames: "server/assets/[name]-[hash][extname]",
    },
  };
}

export default defineConfig([
  createClientBuild(false),
  createServerBuild(false),
  createClientBuild(true),
  createServerBuild(true),
  {
    cwd: packageRoot,
    input: {
      index: "src/index.ts",
      "jsx-runtime": "src/jsx-runtime.ts",
      "render/index": "src/render/index.ts",
      "internal/server-response": "src/context/server-response.ts",
      ...internalEntries,
    },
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
