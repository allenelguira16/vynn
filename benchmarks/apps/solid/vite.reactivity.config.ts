import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  logLevel: "silent",
  build: {
    outDir: "dist/reactivity",
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL("./src/Reactivity.ts", import.meta.url)),
      formats: ["es"],
      fileName: "reactivity",
    },
    minify: "oxc",
    sourcemap: false,
    reportCompressedSize: false,
    target: "es2022",
  },
});
