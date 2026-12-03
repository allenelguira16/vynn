import { defineConfig } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const browserDirectory = dirname(fileURLToPath(import.meta.url));
const fixtureDirectory = resolve(browserDirectory, "fixture");
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: browserDirectory,
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 1,
  reporter: [
    ["list"],
    [
      "html",
      {
        outputFolder: resolve(browserDirectory, ".playwright/report"),
        open: "never",
      },
    ],
  ],
  outputDir: resolve(browserDirectory, ".playwright/results"),
  use: {
    baseURL: "http://127.0.0.1:4176",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "pnpm --dir ../../.. exec vite preview --config tests/browser/fixture/vite.config.ts --host 127.0.0.1 --port 4176 --strictPort",
    cwd: fixtureDirectory,
    port: 4176,
    reuseExistingServer: !isCI,
    timeout: 30_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
