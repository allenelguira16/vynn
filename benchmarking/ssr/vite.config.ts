import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  resolve: {
    alias: [
      { find: /^@vynn\\/reactivity\\/internal$/, replacement: fileURLToPath(new URL("../../packages/reactivity/src/internal.ts", import.meta.url)) },
      { find: /^@vynn\\/reactivity$/, replacement: fileURLToPath(new URL("../../packages/reactivity/src/index.ts", import.meta.url)) },
      { find: /^@vynn\\/render\\/internal$/, replacement: fileURLToPath(new URL("../../packages/render/src/internal.ts", import.meta.url)) },
      { find: /^@vynn\\/render$/, replacement: fileURLToPath(new URL("../../packages/render/src/index.ts", import.meta.url)) },
    ],
  },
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
