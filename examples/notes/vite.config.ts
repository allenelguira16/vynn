import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { compression } from "vite-plugin-compression2";
import vynn from "vite-plugin-vynn";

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
    port: 3002,
    strictPort: true,
  },
  server: {
    port: 3002,
    strictPort: true,
  },
});
