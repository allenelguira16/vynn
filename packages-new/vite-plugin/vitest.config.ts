import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const compilerEntry = fileURLToPath(new URL("../compiler/src/index.ts", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@vynn-next/compiler": compilerEntry
    }
  },
  test: {
    include: ["tests/**/*.test.ts"]
  }
});
