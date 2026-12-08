import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const entry = fileURLToPath(new URL("./src/server/index.ts", import.meta.url));

export default defineConfig({
  build: {
    ssr: entry,
    outDir: "dist/server",
    emptyOutDir: false,
    sourcemap: true,
    rollupOptions: {
      output: {
        entryFileNames: "index.js"
      },
      external: (id) => id.startsWith("node:")
    }
  }
});
