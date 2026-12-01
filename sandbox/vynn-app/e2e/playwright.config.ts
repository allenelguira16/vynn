import { defineConfig } from "@playwright/test";

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: ".",
  testMatch: "production.spec.ts",
  fullyParallel: false,
  forbidOnly: isCI,
  retries: 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  outputDir: "test-results",
  use: {
    headless: true,
    trace: "retain-on-failure",
    extraHTTPHeaders: {
      "x-e2e-nonce": "phase7-nonce",
    },
  },
  projects: [
    {
      name: "vite-preview",
      use: {
        browserName: "chromium",
        baseURL: "http://127.0.0.1:4173",
      },
    },
    {
      name: "node-adapter",
      use: {
        browserName: "chromium",
        baseURL: "http://127.0.0.1:4174",
      },
    },
  ],
  webServer: [
    {
      command:
        "pnpm exec vite preview --config fixture/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort",
      url: "http://127.0.0.1:4173/__e2e/ready",
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
    {
      command: "pnpm exec tsx serve-node.ts",
      url: "http://127.0.0.1:4174/__e2e/ready",
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
  ],
});
