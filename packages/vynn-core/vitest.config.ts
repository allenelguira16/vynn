import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { vynnOxcPlugin } from "../vite-plugin/src/plugins/jsx-transpiler.ts";

const errorBoundaryPath = fileURLToPath(
  new URL("./src/context/error-boundary.ts", import.meta.url),
);

export default defineConfig({
  plugins: [vynnOxcPlugin()],
  resolve: {
    // Keep the client adapter and source components on one framework
    // context module instance. Otherwise its host hook reads a different
    // Owner-context symbol from Catch and Context providers in these tests.
    alias: {
      "vynn/internal/context/error-boundary": errorBoundaryPath,
    },
    // Component/hydration tests exercise the browser renderer even when
    // Vitest itself runs in Node and provides jsdom per test file.
    conditions: ["browser", "module", "development|production"],
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["./src/reactivity-runtime.ts"],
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
