import { fileURLToPath } from "node:url";

import { transformVynnOxcWithMap } from "../../packages/compiler/src/index.ts";
import type { Plugin, Rolldown } from "vite";
import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const packagesSource = new URL("../../packages/", import.meta.url);
const source = (path: string): string => fileURLToPath(new URL(path, packagesSource));

function vynnMemoryProfilerJsxPlugin(): Plugin {
  return {
    name: "vynn-memory-profiler-jsx",
    enforce: "pre",
    transform(sourceCode, id) {
      if (id.includes("node_modules") || id.startsWith("\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\.(?:[cm]?[jt]sx?)$/i.test(cleanId) || !sourceCode.includes("<")) return null;

      const result = transformVynnOxcWithMap(sourceCode, cleanId);
      return {
        code: result.code,
        map: result.map as Rolldown.SourceMapInput | null,
      };
    },
  };
}

export default defineConfig({
  root: rootDir,
  plugins: [vynnMemoryProfilerJsxPlugin()],
  resolve: {
    alias: [
      { find: /^@vynn\/reactivity\/internal$/, replacement: source("reactivity/src/internal.ts") },
      { find: /^@vynn\/reactivity$/, replacement: source("reactivity/src/index.ts") },
      { find: /^@vynn\/render\/internal$/, replacement: source("render/src/internal.ts") },
      { find: /^@vynn\/render$/, replacement: source("render/src/index.ts") },
      { find: /^@vynn\/client$/, replacement: source("client/src/index.ts") },
      { find: /^vynn\/jsx-runtime$/, replacement: source("vynn/src/jsx-runtime.ts") },
      { find: /^vynn$/, replacement: source("vynn/src/index.ts") },
    ],
  },
  define: {
    "import.meta.env.SSR": "false",
  },
  build: {
    lib: {
      entry: fileURLToPath(new URL("./src/entry.ts", import.meta.url)),
      formats: ["es"],
      fileName: "runtime",
    },
    minify: false,
    outDir: fileURLToPath(new URL("./.cache/vynn-runtime-bench", import.meta.url)),
    emptyOutDir: true,
  },
});
