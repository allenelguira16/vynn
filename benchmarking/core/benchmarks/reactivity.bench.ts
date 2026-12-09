import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as runtime from "../.cache/vynn-core-bench/core-runtime.js";

const {
  $computed,
  $renderEffect,
  $state,
  $store,
  createOwner,
  disposeOwner,
  runWithOwner
} = runtime;

let benchmarkSink: unknown;

function assertBenchmarkSink(): void {
  if (benchmarkSink === undefined) {
    throw new Error("The benchmark did not produce a result.");
  }
}

test("core reactive graph propagation", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void,
    options: { time?: number; warmupTime?: number } = {}
  ) => {
    const baselinePath = `.baselines/${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync(".baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run(options);
    } else if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath),
        options
      );
    } else {
      await bench(label, operation).run(options);
    }
  };

  const fanOutOwner = createOwner(null);
  const fanOut = runWithOwner(fanOutOwner, () => {
    const source = $state(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      $computed(() => source.value + index)
    );

    return { source, derived };
  });

  try {
    const update = () => {
      fanOut.source.value++;
      benchmarkSink = fanOut.derived.reduce((sum, value) => sum + value.value, 0);
    };

    update();
    await run(
      "one source updating 1,000 computed values",
      "core-graph-fan-out-1000",
      update
    );
    assertBenchmarkSink();
  } finally {
    disposeOwner(fanOutOwner);
  }

  const fanInOwner = createOwner(null);
  const fanIn = runWithOwner(fanInOwner, () => {
    const sources = Array.from({ length: 1_000 }, (_, index) => $state(index));
    const total = $computed(() =>
      sources.reduce((sum, source) => sum + source.value, 0)
    );

    return { sources, total };
  });

  try {
    const update = () => {
      fanIn.sources[500]!.value++;
      benchmarkSink = fanIn.total.value;
    };

    update();
    await run(
      "1,000 sources feeding one computed value",
      "core-graph-fan-in-1000",
      update
    );
    assertBenchmarkSink();
  } finally {
    disposeOwner(fanInOwner);
  }
});

test("core store dependency tracking", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void
  ) => {
    const baselinePath = `.baselines/${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync(".baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run();
    } else if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath)
      );
    } else {
      await bench(label, operation).run();
    }
  };

  const owner = createOwner(null);
  const recompute = runWithOwner(owner, () => {
    const record: Record<string, number> = {};
    for (let index = 0; index < 64; index++) record[`value${index}`] = index;

    const state = $store(record);
    const selectedKey = $state("value0");
    const selectedValue = $computed(() => state[selectedKey.value] ?? 0);

    return () => {
      for (let index = 0; index < 256; index++) {
        selectedKey.value = `value${index % 64}`;
        benchmarkSink = selectedValue.value;
      }
    };
  });

  try {
    recompute();
    await run(
      "64 dynamic store keys × 256 dependency changes",
      "core-store-dynamic-key-churn",
      recompute
    );
    assertBenchmarkSink();
  } finally {
    disposeOwner(owner);
  }
});

test("core nested store reads across 1,000 records", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void
  ) => {
    const baselinePath = `.baselines/${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync(".baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run();
    } else if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath)
      );
    } else {
      await bench(label, operation).run();
    }
  };

  const owner = createOwner(null);
  const recompute = runWithOwner(owner, () => {
    const items = $store(
      Array.from({ length: 1_000 }, (_, index) => ({
        id: index,
        profile: { score: index % 100 }
      }))
    );
    const revision = $state(0);
    const total = $computed(() => {
      revision.value;
      let sum = 0;
      for (const item of items) sum += item.profile.score;
      return sum;
    });

    return () => {
      revision.value++;
      benchmarkSink = total.value;
    };
  });

  try {
    recompute();
    await run(
      "recompute a derived total from 1,000 nested records",
      "core-store-nested-reads-1000",
      recompute
    );
    assertBenchmarkSink();
  } finally {
    disposeOwner(owner);
  }
});

test("core owner and computation lifecycle", async ({ bench }) => {
  const run = async (
    label: string,
    baselineName: string,
    operation: () => void,
    options: { time?: number; warmupTime?: number } = {}
  ) => {
    const baselinePath = `.baselines/${baselineName}.json`;

    if (process.env.VYNN_BENCH_UPDATE_BASELINE === "1") {
      mkdirSync(".baselines", { recursive: true });
      await bench(label, { writeResult: baselinePath }, operation).run(options);
    } else if (existsSync(baselinePath)) {
      await bench.compare(
        bench(label, operation),
        bench.from(`baseline: ${label}`, baselinePath),
        options
      );
    } else {
      await bench(label, operation).run(options);
    }
  };

  const createAndDispose = () => {
    let total = 0;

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
  };

  await run(
    "create/dispose 64 owners × 16 state/computed pairs",
    "core-owner-create-dispose-64x16",
    createAndDispose,
    { time: 3_000, warmupTime: 1_000 }
  );
  assertBenchmarkSink();

  const siblingParent = createOwner(null);
  const createAndDisposeSiblings = (reverse: boolean) => {
    const children = Array.from({ length: 1_000 }, () => createOwner(siblingParent));
    const ordered = reverse ? children.reverse() : children;

    let disposed = 0;
    for (const child of ordered) {
      disposeOwner(child);
      disposed++;
    }
    benchmarkSink = disposed;
  };

  await run(
    "create/dispose 1,000 sibling owners in insertion order",
    "core-owner-sibling-dispose-forward-1000",
    () => createAndDisposeSiblings(false),
    { time: 3_000, warmupTime: 1_000 }
  );
  assertBenchmarkSink();

  await run(
    "create/dispose 1,000 sibling owners in reverse order",
    "core-owner-sibling-dispose-reverse-1000",
    () => createAndDisposeSiblings(true),
    { time: 3_000, warmupTime: 1_000 }
  );
  assertBenchmarkSink();
  disposeOwner(siblingParent);

  const owner = createOwner(null);
  const updateEffect = runWithOwner(owner, () => {
    const state = $state(0);
    let observed = 0;

    $renderEffect(() => {
      observed = state.value;
    });

    return () => {
      state.value++;
      benchmarkSink = observed;
    };
  });

  try {
    updateEffect();
    await run(
      "synchronous render-effect update",
      "core-render-effect-update",
      updateEffect
    );
    assertBenchmarkSink();
  } finally {
    disposeOwner(owner);
  }
});
