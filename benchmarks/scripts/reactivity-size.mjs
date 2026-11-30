import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const apps = [
  { id: "vynn", label: "Vynn", packageName: "@vynn-bench/vynn" },
  { id: "solid", label: "Solid 2", packageName: "@vynn-bench/solid" },
  { id: "svelte", label: "Svelte 5", packageName: "@vynn-bench/svelte" },
];

function runBuild(app) {
  const args = [
    "--filter",
    app.packageName,
    "exec",
    "vite",
    "build",
    "--config",
    "vite.reactivity.config.ts",
  ];
  const isWindows = process.platform === "win32";
  const command = isWindows ? process.env.ComSpec ?? "cmd.exe" : "pnpm";
  const commandArgs = isWindows
    ? ["/d", "/s", "/c", ["pnpm", ...args].join(" ")]
    : args;
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: "inherit",
    windowsVerbatimArguments: isWindows,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Reactivity bundle build failed for ${app.label} with exit code ${result.status}.`);
  }
}

function formatKb(bytes) {
  return `${(bytes / 1000).toFixed(2)} kB`;
}

async function main() {
  const results = [];

  for (const app of apps) {
    console.log(`Building ${app.label} standalone reactive state...`);
    runBuild(app);

    const output = resolve(root, "benchmarks/apps", app.id, "dist/reactivity/reactivity.js");
    const content = await readFile(output);
    results.push({
      framework: app.label,
      raw: content.byteLength,
      gzip: gzipSync(content, { level: 9 }).byteLength,
      brotli: brotliCompressSync(content, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
      }).byteLength,
    });
  }

  const headers = ["Framework", "Raw JS", "Gzip", "Brotli"];
  const values = results.map(item => [
    item.framework,
    formatKb(item.raw),
    formatKb(item.gzip),
    formatKb(item.brotli),
  ]);
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...values.map(row => row[index].length)),
  );
  const line = row => row.map((value, index) => value.padEnd(widths[index])).join("  ");

  console.log("");
  console.log("STANDALONE REACTIVE STATE (ESM, minified, gzip level 9, Brotli quality 11)");
  console.log(line(headers));
  console.log(widths.map(width => "-".repeat(width)).join("  "));
  for (const row of values) console.log(line(row));

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    methodology: "Standalone state primitive read/write with no JSX, DOM renderer, or component runtime. React and Preact hook state are excluded because they require renderer-managed component context.",
    results,
  };
  const reportPath = resolve(root, "benchmarks/results/reactivity-size.json");
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + String.fromCharCode(10));
  console.log("");
  console.log("Wrote benchmarks/results/reactivity-size.json.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
