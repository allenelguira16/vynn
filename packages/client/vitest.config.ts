import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // This package exercises the browser runtime. Vitest's Node environment
    // otherwise selects @vynn/render's server conditional exports, even in
    // jsdom test files, producing SSR_ELEMENT nodes during DOM hydration.
    conditions: ["browser", "module", "development|production"],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    clearMocks: true,
    restoreMocks: true,
  },
});
