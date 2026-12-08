import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const source = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig(({ mode }) => {
  const ssr = mode === "ssr";
  const entries = {
    index: source("index.ts"),
    "jsx-runtime": source("jsx-runtime.ts"),
    "internal/state": source("reactivity/state-value.ts"),
    render: source("render/index.ts"),
    ...(ssr
      ? {
          server: source("server/index.ts"),
          "server/node": source("server/node.ts"),
          "internal/server-response": source("runtime/server-response.ts"),
          "server-functions/client": source("server-functions/client.ts"),
          "server-functions/server": source("server-functions/server.ts"),
        }
      : {
          client: source("client/index.ts"),
          "server-functions/client": source("server-functions/client.ts"),
        }),
  };

  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    build: {
      // Let Vite set its built-in import.meta.env.SSR flag from the actual
      // build target instead of overriding it as an ordinary define.
      ssr,
      lib: {
        entry: entries,
        formats: ["es"],
        fileName: (_format, entryName) => `${entryName}.js`,
      },
      outDir: ssr ? "dist/server" : "dist/client",
      emptyOutDir: true,
      sourcemap: true,
      rollupOptions: {
        external: (id) => id.startsWith("node:"),
        output: {
          chunkFileNames: "chunks/[name]-[hash].js",
        },
      },
    },
  };
});
