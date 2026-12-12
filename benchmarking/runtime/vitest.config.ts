import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const solidModules = fileURLToPath(
  new URL(".cache/solid/node_modules/", import.meta.url),
);

export default defineConfig({
  root: rootDir,
  resolve: {
    alias: [
      {
        find: /^solid-js$/,
        replacement: solidModules + "solid-js/dist/solid.js",
      },
      {
        find: /^@solidjs\\/web$/,
        replacement: solidModules + "@solidjs/web/dist/web.js",
      },
    ],
  },
  test: {
    environment: "jsdom",
    benchmark: {
      include: ["benchmarks/**/*.bench.ts"],
    },
  },
});
