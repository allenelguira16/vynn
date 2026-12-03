import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  build: {
    ssr: fileURLToPath(new URL("./src/entry.ts", import.meta.url)),
    minify: false,
    outDir: fileURLToPath(new URL("./.cache/vynn-ssr-bench", import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        format: "es",
        entryFileNames: "ssr.js",
      },
    },
  },
});
