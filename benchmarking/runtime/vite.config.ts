import { fileURLToPath } from "node:url";

import { transformVynnOxcWithMap } from "../../packages/vynn-compiler/src/index.ts";
import type { Plugin, Rolldown } from "vite";
import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const vynnCoreSource = new URL("../../packages/vynn-core/src/", import.meta.url);

function vynnMemoryProfilerJsxPlugin(): Plugin {
  return {
    name: "vynn-memory-profiler-jsx",
    enforce: "pre",
    transform(source, id) {
      if (id.includes("node_modules") || id.startsWith("\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\.(?:[cm]?[jt]sx?)$/i.test(cleanId) || !source.includes("<")) return null;

      const result = transformVynnOxcWithMap(source, cleanId);
      if (cleanId.endsWith("/RendererPage.tsx")) {
        console.log("[renderer-bench:compiled RendererPage.tsx]");
        console.log(result.code);
      }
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
      {
        find: /^vynn\/render$/,
        replacement: fileURLToPath(new URL("render/index.ts", vynnCoreSource)),
      },
      {
        find: /^vynn$/,
        replacement: fileURLToPath(new URL("index.ts", vynnCoreSource)),
      },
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
