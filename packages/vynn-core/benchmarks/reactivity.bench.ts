// @vitest-environment jsdom
import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as runtime from "../node_modules/.cache/vynn-runtime-bench/runtime.js";

const {
  $computed,
  $renderEffect,
  $state,
  createOwner,
  disposeOwner,
  runWithOwner,
} = runtime;

let benchmarkSink: unknown;

function assertBenchmarkSink(): void {
  if (benchmarkSink === undefined) {
    throw new Error("The benchmark did not produce a result.");
  }
}

test("reactivity graph propagation", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void,
    options: { time?: number; warmupTime?: number } = {},
  ): Promise<void> => {
    const baselinePath = `benchmarks/.baselines/reactivity-${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync("benchmarks/.baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run(options);
      return;
    }

    if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath),
        options,
      );
      return;
    }

    await bench(label, operation).run(options);
  };

  const fanOutOwner = createOwner(null);
  const fanOut = runWithOwner(fanOutOwner, () => {
    const source = $state(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      $computed(() => source.value + index),
    );

    return { source, derived };
  });

  try {
    const prime = () => {
      fanOut.source.value++;
      benchmarkSink = fanOut.derived.reduce((sum, value) => sum + value.value, 0);
    };
    prime();

    await run("one source updating 1,000 derived values", "fan-out-1000", () => {
      prime();
    });
    assertBenchmarkSink();
  } finally {
    disposeOwner(fanOutOwner);
  }

  const fanInOwner = createOwner(null);
  const fanIn = runWithOwner(fanInOwner, () => {
    const sources = Array.from({ length: 1_000 }, (_, index) => $state(index));
    const total = $computed(() =>
      sources.reduce((sum, source) => sum + source.value, 0),
    );

    return { sources, total };
  });

  try {
    const update = () => {
      fanIn.sources[500].value++;
      benchmarkSink = fanIn.total.value;
    };
    update();

    await run("1,000 sources feeding one derived value", "fan-in-1000", update);
    assertBenchmarkSink();
  } finally {
    disposeOwner(fanInOwner);
  }
});

test("reactivity allocation and effect lifecycle", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void,
    options: { time?: number; warmupTime?: number } = {},
  ): Promise<void> => {
    const baselinePath = `benchmarks/.baselines/reactivity-${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync("benchmarks/.baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run(options);
      return;
    }

    if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath),
        options,
      );
      return;
    }

    await bench(label, operation).run(options);
  };

  await run(
    "create/dispose 64 owners × 16 state/computed pairs",
    "create-dispose-64x16",
    () => {
      let total = 0;

      // Spread the same 1,024 state/computed pairs across many small owner
      // lifetimes so cleanup cost is not dominated by one large owner graph.
      for (let batch = 0; batch < 64; batch++) {
        const owner = createOwner(null);

        try {
          total += runWithOwner(owner, () => {
            const values = Array.from({ length: 16 }, (_, index) => {
              const state = $state(batch * 16 + index);
              return $computed(() => state.value * 2);
            });

            return values.reduce((sum, value) => sum + value.value, 0);
          });
        } finally {
          disposeOwner(owner);
        }
      }

      benchmarkSink = total;
    },
    { time: 3_000, warmupTime: 1_000 },
  );
  assertBenchmarkSink();

  const effectOwner = createOwner(null);
  const effect = runWithOwner(effectOwner, () => {
    const state = $state(0);
    let observed = 0;

    $renderEffect(() => {
      observed = state.value;
    });

    return {
      update() {
        state.value++;
        benchmarkSink = observed;
      },
    };
  });

  try {
    effect.update();

    await run("synchronous render-effect update", "render-effect-update", () => {
      effect.update();
    });
    assertBenchmarkSink();
  } finally {
    disposeOwner(effectOwner);
  }
});
