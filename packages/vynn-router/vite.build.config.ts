import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

import { vynnOxcPlugin } from "../vite-plugin/src/plugins/jsx-transpiler.ts";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [vynnOxcPlugin()],
  build: {
    lib: {
      entry: fileURLToPath(new URL("./src/index.tsx", import.meta.url)),
      formats: ["es"],
      fileName: "index",
    },
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      external: (id) => id === "vynn" || id.startsWith("vynn/") || id.startsWith("node:"),
    },
  },
});
