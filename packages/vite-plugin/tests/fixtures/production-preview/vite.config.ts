import { defineConfig } from "vite";
import vynn from "../../../src/index.ts";

export default defineConfig({
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "stream",
      serverFunctions: true,
    }),
  ],
});
