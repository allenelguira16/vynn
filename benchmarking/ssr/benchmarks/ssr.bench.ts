import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as generatedSSR from "../.cache/vynn-ssr-bench/ssr.js";
import type * as SSRExports from "../src/entry";

// Vite emits the benchmark entry as JavaScript without declarations. Keep the
// generated runtime import, but take its public shape from the source entry.
const {
  createSSRNode,
  createSSRText,
  appendSSRNode,
  setSSRAttribute,
  renderToServer,
} = generatedSSR as unknown as typeof SSRExports;

let benchmarkSink: unknown;

function assertBenchmarkSink(): void {
  if (benchmarkSink === undefined) {
    throw new Error("The benchmark did not produce a result.");
  }
}

test("server rendering and serialization", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void | Promise<void>,
  ): Promise<void> => {
    const baselinePath = `.baselines/ssr-${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync(".baselines", { recursive: true });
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

  await run("string SSR of 1,000 rows", "string-1000-rows", async () => {
    const result = await renderToServer(() => {
      const main = createSSRNode("main");

      for (let index = 0; index < 1_000; index++) {
        const article = createSSRNode("article");
        setSSRAttribute(article, "data-id", String(index));

        const heading = createSSRNode("h2");
        appendSSRNode(heading, createSSRText(`Item ${index}`));

        const description = createSSRNode("p");
        appendSSRNode(
          description,
          createSSRText(`A representative row with item number ${index}.`),
        );

        appendSSRNode(article, heading);
        appendSSRNode(article, description);
        appendSSRNode(main, article);
      }

      return [main] as never;
    }, "string");

    benchmarkSink = result.body.length;
  });
  assertBenchmarkSink();


});
