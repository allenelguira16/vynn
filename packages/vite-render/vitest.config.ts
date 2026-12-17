import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The renderer package's tests exercise its DOM implementation. Resolve
    // the browser condition instead of the Node/SSR build under Vitest.
    conditions: ["browser", "module", "development|production"],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    clearMocks: true,
    restoreMocks: true,
  },
});
