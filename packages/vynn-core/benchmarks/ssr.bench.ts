// @vitest-environment node
import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as ssr from "../node_modules/.cache/vynn-ssr-bench/ssr.js";

const { createSSRNode, createSSRText, createSSRAsync, renderToServer } = ssr;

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
    const baselinePath = `benchmarks/.baselines/ssr-${baselineName}.json`;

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

  await run("synchronous SSR of 1,000 rows", "sync-1000-rows", () => {
    const result = renderToServer(() => {
      const main = createSSRNode("main");

      for (let index = 0; index < 1_000; index++) {
        const article = createSSRNode("article");
        article.attributes["data-id"] = String(index);

        const heading = createSSRNode("h2");
        heading.appendChild(createSSRText(`Item ${index}`));

        const description = createSSRNode("p");
        description.appendChild(
          createSSRText(`A representative row with item number ${index}.`),
        );

        article.appendChild(heading);
        article.appendChild(description);
        main.appendChild(article);
      }

      return [main] as never;
    }, "sync");

    benchmarkSink = result.body.length;
  });
  assertBenchmarkSink();

  await run("async SSR resolving 32 promises", "async-32-promises", async () => {
    const result = await renderToServer(
      () => [
        createSSRAsync(
          () => [createSSRText("Loading")],
          () => [createSSRText("Resolved content")],
          Array.from({ length: 32 }, () => Promise.resolve()),
        ),
      ] as never,
      "async",
    );

    benchmarkSink = result.body.length;
  });
  assertBenchmarkSink();
});
