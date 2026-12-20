import tailwindcss from "@tailwindcss/vite";
import vynn from "@vynn/vite";
import { defineConfig } from "vite";
import { compression } from "vite-plugin-compression2";

export default defineConfig({
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "stream",
    }),
    tailwindcss(),
    compression(),
  ],
  preview: {
    port: 3000,
    strictPort: true,
  },
  server: {
    port: 3000,
    strictPort: true,
  },
});
