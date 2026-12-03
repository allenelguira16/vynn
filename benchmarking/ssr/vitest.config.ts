import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: rootDir,
  test: {
    environment: "node",
    experimental: {
      viteModuleRunner: false,
    },
    benchmark: {
      include: ["benchmarks/**/*.bench.ts"],
    },
  },
});
