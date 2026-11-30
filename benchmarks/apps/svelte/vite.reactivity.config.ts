import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  logLevel: "silent",
  plugins: [svelte()],
  build: {
    outDir: "dist/reactivity",
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL("./src/Reactivity.svelte.ts", import.meta.url)),
      formats: ["es"],
      fileName: "reactivity",
    },
    minify: "oxc",
    sourcemap: false,
    reportCompressedSize: false,
    target: "es2022",
  },
});
