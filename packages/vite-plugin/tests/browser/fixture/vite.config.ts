import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import vynn from "../../../src/index.ts";

export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  plugins: [vynn({ ssr: true, ssrMode: "stream" })],
  preview: {
    host: "127.0.0.1",
    port: 4176,
    strictPort: true,
  },
});
