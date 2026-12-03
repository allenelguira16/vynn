import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: {
      entry: fileURLToPath(
        new URL("../vynn-compiler/benchmarks/compiler-entry.ts", import.meta.url),
      ),
      formats: ["es"],
      fileName: "compiler",
    },
    minify: false,
    outDir: fileURLToPath(
      new URL("../vynn-compiler/node_modules/.cache/vynn-compiler-bench", import.meta.url),
    ),
    emptyOutDir: true,
    rollupOptions: {
      external: [
        "entities",
        "esrap",
        "esrap/languages/tsx",
        "oxc-parser",
      ],
    },
  },
});
