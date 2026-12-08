import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(({ mode }) => {
  const withState = mode === "with-state";
  return ({
  root: rootDir,
  define: {
    "import.meta.env.SSR": "false",
  },
  build: {
    lib: {
      entry: fileURLToPath(new URL(
        withState ? "./size/with-state.ts" : "./size/baseline.ts",
        import.meta.url,
      )),
      formats: ["es"],
      fileName: "counter",
    },
    minify: true,
    sourcemap: false,
    outDir: fileURLToPath(new URL(
      withState ? "./.cache/size-with-state" : "./.cache/size-baseline",
      import.meta.url,
    )),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
  });
});
