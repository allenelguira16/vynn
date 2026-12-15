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
  external: (id: string) => nodeBuiltins.has(id) || id.startsWith("@vynn/reactivity") || id.startsWith("@vynn/runtime"),
  preserveEntrySignatures: "strict" as const,
};

const commonOutput = {
  dir: resolve(packageRoot, "dist"),
  format: "es" as const,
  sourcemap: true,
  preserveModules: true,
  preserveModulesRoot: "src",
};

const clientInput = {
  index: "src/index.ts",
  "jsx-runtime": "src/jsx-runtime.ts",
  render: "src/render/index.ts",
  client: "src/client/index.ts",
  "internal/server-response": "src/context/server-response.ts",
  "server-functions/client": "src/server-functions/client.ts",
};

const serverInput = {
  index: "src/index.ts",
  "jsx-runtime": "src/jsx-runtime.ts",
  render: "src/render/index.ts",
  server: "src/server/index.ts",
  "server/node": "src/server/node.ts",
  "internal/server-response": "src/context/server-response.ts",
  "server-functions/client": "src/server-functions/client.ts",
  "server-functions/server": "src/server-functions/server.ts",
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
      // Each output root is cleaned once before its paired client/server builds.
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
      // The paired client build has already cleaned this output root.
      cleanDir: false,
      entryFileNames: "server/[name].js",
      chunkFileNames: "server/chunks/[name]-[hash].js",
      assetFileNames: "server/assets/[name]-[hash][extname]",
    },
  };
}

export default defineConfig([
  // Production artifacts are the package's default exports.
  createClientBuild(false),
  createServerBuild(false),

  // Vite selects these artifacts with its "development" export condition.
  // Keep development and production builds separate so dev diagnostics remain
  // available without shipping them in production runtime bundles.
  createClientBuild(true),
  createServerBuild(true),

  {
    cwd: packageRoot,
    input: {
      index: "src/index.ts",
      "jsx-runtime": "src/jsx-runtime.ts",
      "render/index": "src/render/index.ts",
      "client/index": "src/client/index.ts",
      "server/index": "src/server/index.ts",
      "server/node": "src/server/node.ts",
      "server/response": "src/server/response.ts",
      "server-functions/client": "src/server-functions/client.ts",
      "server-functions/server": "src/server-functions/server.ts",
    },
    platform: "neutral",
    external: (id: string) => nodeBuiltins.has(id) || id.startsWith("@vynn/reactivity") || id.startsWith("@vynn/runtime"),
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
      // The JavaScript builds already clean the parent dist directory.
      cleanDir: false,
    },
  },
]);
