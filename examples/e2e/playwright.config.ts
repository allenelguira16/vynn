import { defineConfig } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const e2eDirectory = dirname(fileURLToPath(import.meta.url));
const examplesDirectory = resolve(e2eDirectory, "..");
const isCI = Boolean(process.env.CI);

const server = (
  name: string,
  port: number,
  extraEnv: Record<string, string | undefined> = {},
) => ({
  command:
    "pnpm exec vite preview --host 127.0.0.1 --port " +
    port +
    " --strictPort",
  cwd: resolve(examplesDirectory, name),
  port,
  reuseExistingServer: !isCI,
  timeout: 30_000,
  stdout: "pipe",
  stderr: "pipe",
  env: { ...process.env, ...extraEnv },
});

const mockModule = resolve(e2eDirectory, "mock-pokeapi.mjs");
const nodeOptions = [
  process.env.NODE_OPTIONS,
  "--import=" + pathToFileURL(mockModule).href,
]
  .filter(Boolean)
  .join(" ");

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  outputDir: "test-results",
  use: {
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: [
    server("todo", 4173),
    server("notes", 4174),
    server("pokedex", 4175, { NODE_OPTIONS: nodeOptions }),
  ],
});
