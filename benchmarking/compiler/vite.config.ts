import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  build: {
    lib: {
      entry: fileURLToPath(new URL("./src/entry.ts", import.meta.url)),
      formats: ["es"],
      fileName: "compiler",
    },
    minify: false,
    outDir: fileURLToPath(new URL("./.cache/vynn-compiler-bench", import.meta.url)),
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
