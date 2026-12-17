import { defineConfig } from "vitest/config";

import { transformVynnOxcWithMap } from "@vynn/compiler";

const vynnOxcPlugin = {
  name: "@vynn/router-test-jsx",
  enforce: "pre",
  transform(source: string, id: string) {
    const filename = id.split("?", 1)[0] || id;
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(filename) || !source.includes("<")) return null;
    const result = transformVynnOxcWithMap(source, filename);
    return { code: result.code, map: result.map as never };
  },
};

export default defineConfig({
  plugins: [vynnOxcPlugin],
  // Browser tests run in Vitest's client environment. Keep root imports on the
  // browser export; Node-marked SSR tests use the independent SSR resolver.
  resolve: {
    conditions: ["browser", "module", "development|production"],
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    // jsdom uses Vitest's client dependency optimizer. Bundle Vynn there so
    // package-root imports resolve the browser export, while files marked
    // with @vitest-environment node keep using the Node export.
    deps: {
      optimizer: {
        client: {
          include: ["vynn-rewrite", "@vynn/reactivity", "@vynn/render", "@vynn/server", "@vynn/client"],
        },
      },
    },
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html", "json"],
      reportsDirectory: "./coverage",
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: ["src/**/*.d.ts"],
    },
  },
});
