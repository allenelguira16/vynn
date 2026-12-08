import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const source = (path: string) => fileURLToPath(new URL("./src/" + path, import.meta.url));

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: source("index.ts"),
        "jsx-runtime": source("jsx-runtime.ts"),
        render: source("render/index.ts"),
        client: source("client/index.ts")
      },
      formats: ["es"],
      fileName: (_format, entryName) => entryName + ".js"
    },
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      external: (id) => id.startsWith("node:")
    }
  }
});
