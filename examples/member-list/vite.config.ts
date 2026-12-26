import tailwindcss from "@tailwindcss/vite";
import vynn from "@vynn/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "stream",
    }),
    tailwindcss(),
  ],
  preview: {
    port: 3001,
    strictPort: true,
  },
  server: {
    port: 3001,
    strictPort: true,
  },
});
