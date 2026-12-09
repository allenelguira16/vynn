import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as runtime from "../.cache/vynn-core-bench/core-runtime.js";

const { $for, $insert, $state, renderToDOM } = runtime;

type ReactiveValue<T> = {
  value: T;
};

type Item = {
  id: number;
  label: string;
};

let benchmarkSink: unknown;

function createItems(version = "A"): Item[] {
  return Array.from({ length: 1_000 }, (_, id) => ({
    id,
    label: `${version}-row-${id}`
  }));
}

function createList(items: ReactiveValue<Item[]>): () => unknown {
  return () => {
    const list = document.createElement("ul");

    $insert(
      list,
      () =>
        $for(
          () => items.value,
          (item, index) => {
            const row = document.createElement("li");
            row.dataset.id = String(item.value.id);
            $insert(row, () => `${item.value.label}:${index.value}`);
            return row;
          },
          item => item.id
        )
    );

    return list;
  };
}

test("core DOM insertion and reconciliation", async ({ bench }) => {
  const run = async (label: string, baselineName: string, operation: () => void) => {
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

  const host = document.createElement("main");
  const nodes = Array.from({ length: 1_000 }, () => document.createElement("div"));

  await run(
    "insert and dispose 1,000 existing DOM nodes",
    "core-dom-insert-1000",
    () => {
      const dispose = $insert(host, nodes);
      benchmarkSink = host.childNodes.length;
      dispose();
    }
  );

  if (benchmarkSink !== 1_000) {
    throw new Error("The insertion benchmark did not mount all 1,000 nodes.");
  }
});

test("core initial 1,000-row mount", async ({ bench }) => {
  const run = async (label: string, baselineName: string, operation: () => void) => {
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

  await run(
    "mount and dispose a keyed list of 1,000 rows",
    "core-dom-mount-keyed-1000",
    () => {
      const target = document.createElement("main");
      const items = $state(createItems());
      const dispose = renderToDOM(createList(items), target);

      benchmarkSink = target.querySelectorAll("li").length;
      dispose();
    }
  );

  if (benchmarkSink !== 1_000) {
    throw new Error("The initial mount benchmark did not render all 1,000 rows.");
  }
});

test("core keyed 1,000-row reconciliation", async ({ bench }) => {
  const run = async (label: string, baselineName: string, operation: () => void) => {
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

  const target = document.createElement("main");
  const items = $state(createItems());
  const dispose = renderToDOM(createList(items), target);
  const ascending = createItems("A");
  const descending = createItems("B").reverse();
  let reversed = false;

  const update = () => {
    items.value = reversed ? ascending : descending;
    reversed = !reversed;
    benchmarkSink = target.textContent?.length ?? 0;
  };

  try {
    update();
    await run(
      "reverse and update 1,000 keyed rows",
      "core-dom-keyed-reconcile-1000",
      update
    );

    if (target.querySelectorAll("li").length !== 1_000) {
      throw new Error("The keyed reconciliation benchmark lost list rows.");
    }
  } finally {
    dispose();
  }
});
