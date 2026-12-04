import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const source = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  build: {
    lib: {
      entry: {
        index: source("index.ts"),
        "server-functions/index": source("server-functions/index.ts"),
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      external: (id) =>
        id.startsWith("node:") ||
        /^(?:@typescript-eslint\/types|entities|esrap|oxc-parser)(?:\/|$)/.test(id),
      output: {
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
});
