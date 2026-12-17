import { defineConfig } from "vitest/config";

import type { Plugin, Rolldown } from "vite";
import { transformVynnOxcWithMap, type VynnCompilerOptions } from "@vynn/compiler";

function vynnOxcPlugin(options: VynnCompilerOptions = {}): Plugin {
  return {
    name: "@vynn/router:test-jsx",
    enforce: "pre",
    transform(source, id) {
      if (id.includes("node_modules") || id.startsWith("\\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\\.(?:[cm]?[jt]sx?)$/i.test(cleanId)) return null;
      if (!source.includes("<")) return null;

      const result = transformVynnOxcWithMap(source, cleanId, options);
      return {
        code: result.code,
        map: result.map as Rolldown.SourceMapInput | null,
      };
    },
  };
}

export default defineConfig({
  plugins: [vynnOxcPlugin()],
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
          include: ["vynn"],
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
