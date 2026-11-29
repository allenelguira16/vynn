import { defineConfig } from "vitest/config";

import { vynnOxcPlugin } from "../vite-plugin/src/plugins/jsx-transpiler.ts";

export default defineConfig({
  plugins: [vynnOxcPlugin()],
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",

    clearMocks: true,
    restoreMocks: true,

    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html"],
      reportsDirectory: "./coverage",
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },

      // Include untested modules as well.
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts"],
    },
  },
});
