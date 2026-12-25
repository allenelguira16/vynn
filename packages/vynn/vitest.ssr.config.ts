import { defineConfig } from "vitest/config";

import { vynnOxcPlugin } from "../vite/src/plugins/jsx-transpiler.ts";

export default defineConfig({
  plugins: [vynnOxcPlugin()],
  resolve: {
    // Select the server entry points for the complete SSR dependency graph.
    conditions: ["node", "module", "development|production"],
  },
  test: {
    include: [
      "tests/components/provider-context-ssr.test.tsx",
      "tests/components/list-rendering-ssr.test.tsx",
      "tests/components/conditional-rendering-ssr.test.tsx",
      "tests/components/fragment-list-rendering-ssr.test.tsx",
      "tests/components/catch-ssr.test.tsx",
      "tests/components/table-template-ssr.test.tsx",
      "tests/components/svg-template-ssr.test.tsx",
      "tests/components/dynamic-title-ssr.test.tsx",
      "tests/components/parser-fallback-ssr.test.tsx",
    ],
    environment: "node",
    setupFiles: ["./src/reactivity-runtime.ts"],
    clearMocks: true,
    restoreMocks: true,
  },
});
