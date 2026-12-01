import { defineConfig } from "@playwright/test";

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: ".",
  testMatch: "base.spec.ts",
  fullyParallel: false,
  forbidOnly: isCI,
  retries: 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report-base", open: "never" }],
  ],
  outputDir: "test-results-base",
  use: {
    headless: true,
    trace: "retain-on-failure",
    extraHTTPHeaders: {
      "x-e2e-nonce": "phase7-nonce",
    },
    browserName: "chromium",
    baseURL: "http://127.0.0.1:4175/e2e/",
  },
  webServer: {
    command:
      "cross-env VYNN_E2E_BASE=/e2e/ pnpm exec vite preview --config fixture/vite.config.ts --host 127.0.0.1 --port 4175 --strictPort",
    url: "http://127.0.0.1:4175/e2e/__e2e/ready",
    reuseExistingServer: !isCI,
    timeout: 60_000,
  },
});
