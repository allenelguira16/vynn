import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, relative } from "node:path";

function collect(directory) {
  const files = [];
  const visit = current => {
    for (const entry of readdirSync(current)) {
      const fullPath = resolve(current, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) visit(fullPath);
      else if (entry.endsWith(".js")) {
        const source = readFileSync(fullPath);
        files.push({
          path: relative(directory, fullPath).replaceAll("\\", "/"),
          gzip: gzipSync(source).byteLength,
          bytes: source.byteLength,
        });
      }
    }
  };
  visit(directory);
  return files;
}

function sum(files) {
  return files.reduce((total, file) => total + file.gzip, 0);
}

const root = resolve(import.meta.dirname, "..");
const baselineDir = resolve(root, ".cache/size-baseline");
const stateDir = resolve(root, ".cache/size-with-state");
const baseline = collect(baselineDir);
const withState = collect(stateDir);
const entry = files => files.find(file => file.path === "counter.js")?.gzip ?? 0;
const baseEntry = entry(baseline);
const stateEntry = entry(withState);
const baseTotal = sum(baseline);
const stateTotal = sum(withState);

console.log("Vynn minimal counter size (minified ES modules, gzip bytes)");
console.log(`without $state: entry ${baseEntry}, all chunks ${baseTotal}`);
console.log(`with $state(0): entry ${stateEntry}, all chunks ${stateTotal}`);
console.log(`incremental initial entry: ${stateEntry - baseEntry} bytes`);
console.log(`incremental including deferred chunks: ${stateTotal - baseTotal} bytes`);
if (withState.length === 0 || baseline.length === 0) {
  throw new Error("Size fixtures did not produce JavaScript output.");
}
