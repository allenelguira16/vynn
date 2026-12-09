import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  define: {
    "import.meta.env.SSR": "false"
  },
  build: {
    lib: {
      entry: fileURLToPath(new URL("./src/solid-entry.ts", import.meta.url)),
      formats: ["es"],
      fileName: "solid-runtime"
    },
    minify: false,
    outDir: fileURLToPath(new URL("./.cache/solidjs-bench", import.meta.url)),
    emptyOutDir: true
  }
});
