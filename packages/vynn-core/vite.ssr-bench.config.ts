import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: fileURLToPath(
      new URL("./benchmarks/ssr-entry.ts", import.meta.url),
    ),
    minify: false,
    outDir: "node_modules/.cache/vynn-ssr-bench",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        format: "es",
        entryFileNames: "ssr.js",
      },
    },
  },
});
