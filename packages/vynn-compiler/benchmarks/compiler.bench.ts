import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as compiler from "../node_modules/.cache/vynn-compiler-bench/compiler.js";

const { transformVynnOxc, transformVynnOxcWithMap } = compiler;

const staticCards = Array.from(
  { length: 500 },
  (_, index) => `
    <article key={${index}} data-index={${index}}>
      <h2>Item ${index}</h2>
      <p>A static description for item ${index} in a large JSX input.</p>
      <button disabled={${index % 3 === 0}}>Open item</button>
    </article>`,
).join("\n");

const source = `type Item = { id: number; name: string; active: boolean };

export function Cards({ items }: { items: Item[] }) {
  return (
    <main>
      <header><h1>Benchmark cards</h1></header>
      {items.map((item) => (
        <article key={item.id} data-active={item.active}>
          <h2>{item.name}</h2>
          <p>Record {item.id}</p>
          <button disabled={!item.active}>Open</button>
        </article>
      ))}
      ${staticCards}
    </main>
  );
}`;

let benchmarkSink: string | number = "";

test("compiler transform and source-map generation", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void,
  ): Promise<void> => {
    const baselinePath = `benchmarks/.baselines/compiler-${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync("benchmarks/.baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run();
      return;
    }

    if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath),
      );
      return;
    }

    await bench(label, operation).run();
  };

  await run("transform a 500-item JSX module", "transform-500-items", () => {
    benchmarkSink = transformVynnOxc(source, "benchmark.tsx");
  });

  if (typeof benchmarkSink !== "string" || benchmarkSink.length === 0) {
    throw new Error("The compiler benchmark did not produce code.");
  }

  await run("transform a 500-item JSX module with a source map", "source-map-500-items", () => {
    const result = transformVynnOxcWithMap(source, "benchmark.tsx");
    benchmarkSink = result.code.length + (result.map?.mappings.length ?? 0);
  });

  if (typeof benchmarkSink !== "number" || benchmarkSink === 0) {
    throw new Error("The compiler source-map benchmark did not produce a result.");
  }
});
