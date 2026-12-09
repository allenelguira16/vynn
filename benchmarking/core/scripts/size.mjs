import { readdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import { build } from "vite";

const benchmarkDir = fileURLToPath(new URL("..", import.meta.url));
const projectRoot = resolve(benchmarkDir, "../..");
const outputRoot = resolve(benchmarkDir, ".cache/size");

const entries = [
  ["state-only", "size-entries/state.ts"],
  ["reactivity", "size-entries/reactivity.ts"],
  ["dom-rendering", "size-entries/dom.ts"],
  ["complete-client-api", "size-entries/full.ts"]
];

async function listJavaScriptFiles(directory) {
  const files = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await listJavaScriptFiles(path)));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(path);
    }
  }

  return files;
}

const results = [];

for (const [name, relativeEntry] of entries) {
  const outDir = resolve(outputRoot, name);
  await rm(outDir, { recursive: true, force: true });

  await build({
    configFile: false,
    root: benchmarkDir,
    define: {
      "import.meta.env.SSR": "false"
    },
    build: {
      lib: {
        entry: resolve(benchmarkDir, relativeEntry),
        formats: ["es"],
        fileName: name
      },
      target: "es2022",
      minify: true,
      sourcemap: false,
      reportCompressedSize: false,
      emptyOutDir: true,
      outDir,
      rollupOptions: {
        external: id => id.startsWith("node:")
      }
    }
  });

  const files = await listJavaScriptFiles(outDir);
  let minifiedBytes = 0;
  let gzipBytes = 0;

  for (const file of files) {
    const content = await readFile(file);
    minifiedBytes += content.byteLength;
    gzipBytes += gzipSync(content).byteLength;
  }

  results.push({
    entry: name,
    files: files.length,
    minifiedKB: (minifiedBytes / 1024).toFixed(2),
    gzipKB: (gzipBytes / 1024).toFixed(2)
  });
}

console.log("\n@vynn/core consumer bundle sizes (independent entry builds)");
console.table(results);
