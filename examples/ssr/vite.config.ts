import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vynn from "@vynn-next/vite-plugin";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [vynn({ ssr: "stream", serverFunctions: true })],
  server: { port: 3000, strictPort: true },
  preview: { port: 3000, strictPort: true }
});
