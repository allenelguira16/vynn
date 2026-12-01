import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import vynn from "vite-plugin-vynn";

const root = dirname(fileURLToPath(import.meta.url));

const readinessPlugin: Plugin = {
  name: "vynn-e2e-readiness",
  configurePreviewServer(server) {
    return () => {
      server.middlewares.use((request, response, next) => {
        if (request.url !== "/__e2e/ready") {
          next();
          return;
        }

        response.statusCode = 200;
        response.setHeader("content-type", "text/plain; charset=utf-8");
        response.end("ready");
      });
    };
  },
};

export default defineConfig({
  root,
  base: process.env.VYNN_E2E_BASE ?? "/",
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "stream",
      serverFunctions: true,
    }),
    readinessPlugin,
  ],
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
});
