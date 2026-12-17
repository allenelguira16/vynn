import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "rolldown";
import { dts } from "rolldown-plugin-dts";

const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const tsconfig = resolve(packageRoot, "tsconfig.build.json");
const outputDirectory = resolve(packageRoot, "dist");

const input = { index: "src/index.ts", node: "src/node.ts" };
const external = [
  "@vynn/reactivity",
  "@vynn/reactivity/internal",
  "@vynn/render",
  "@vynn/render/internal",
  "node:http",
  "node:stream",
];

export default defineConfig([
  {
    cwd: packageRoot,
    input,
    external,
    platform: "neutral",
    tsconfig,
    preserveEntrySignatures: "strict",
    output: {
      dir: outputDirectory,
      format: "es",
      entryFileNames: "[name].js",
      chunkFileNames: "chunks/[name]-[hash].js",
      sourcemap: true,
      cleanDir: true,
    },
  },
  {
    cwd: packageRoot,
    input,
    external,
    platform: "neutral",
    tsconfig,
    plugins: [
      dts({
        generator: "tsgo",
        dtsOnly: true,
        tsconfig,
        tsgo: { moduleUrl: import.meta.resolve("typescript") },
      }),
    ],
    output: {
      dir: resolve(outputDirectory, "types"),
      format: "es",
      entryFileNames: "[name].d.ts",
      cleanDir: false,
    },
  },
]);
