import { existsSync, mkdirSync } from "node:fs";
import { test } from "vitest";

import * as runtime from "../.cache/vynn-core-bench/core-runtime.js";

type CoreFlowRuntime = typeof import("../../../packages/core/src/render/flow");

const { $for: forExport, $insert, $state, renderToDOM } = runtime;
const $for = forExport as unknown as CoreFlowRuntime["$for"];

type ReactiveValue<T> = {
  value: T;
};

type Item = {
  id: number;
  label: string;
};

type ListOptions = {
  stableRows?: boolean;
  trackIndex?: boolean;
  includeIndex?: boolean;
};

let benchmarkSink: unknown;

function createItems(version = "A"): Item[] {
  return Array.from({ length: 1_000 }, (_, id) => ({
    id,
    label: `${version}-row-${id}`
  }));
}

function createList(
  items: ReactiveValue<Item[]>,
  options: ListOptions = {}
): () => unknown {
  const stableRows = options.stableRows ?? false;
  const trackIndex = options.trackIndex ?? true;
  const includeIndex = options.includeIndex ?? true;

  return () => {
    const list = document.createElement("ul");

    $insert(
      list,
      () =>
        $for(
          () => items.value,
          (item, index) => {
            const row = document.createElement("li");
            row.dataset.id = String(item.id);

            $insert(
              row,
              () => includeIndex
                ? `${item.label}:${index.value}`
                : item.label
            );

            return row;
          },
          item => item.id,
          false,
          stableRows,
          trackIndex
        )
    );

    return list;
  };
}

test("core DOM insertion", async ({ bench }) => {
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
  const run = async (label: string, baselineName: string, stableRows: boolean) => {
    const operation = () => {
      const target = document.createElement("main");
      const items = $state(createItems());
      const dispose = renderToDOM(
        createList(items, {
          stableRows,
          trackIndex: false,
          includeIndex: false
        }),
        target
      );

      benchmarkSink = target.querySelectorAll("li").length;
      dispose();
    };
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
    "mount/dispose 1,000 keyed rows (dynamic row range)",
    "core-dom-mount-keyed-dynamic-1000",
    false
  );
  if (benchmarkSink !== 1_000) {
    throw new Error("The dynamic-row mount benchmark did not render all rows.");
  }

  await run(
    "mount/dispose 1,000 keyed rows (stable row)",
    "core-dom-mount-keyed-stable-1000",
    true
  );
  if (benchmarkSink !== 1_000) {
    throw new Error("The stable-row mount benchmark did not render all rows.");
  }
});

test("core stable keyed reorder without row updates", async ({ bench }) => {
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
  const original = createItems();
  const ascending = original;
  const descending = [...original].reverse();
  const items = $state(ascending);
  const dispose = renderToDOM(
    createList(items, {
      stableRows: true,
      trackIndex: false,
      includeIndex: false
    }),
    target
  );
  let reversed = false;

  const reorder = () => {
    items.value = reversed ? ascending : descending;
    reversed = !reversed;
    benchmarkSink = target.querySelectorAll("li").length;
  };

  try {
    reorder();
    await run(
      "reverse 1,000 stable keyed rows without changing row data",
      "core-dom-stable-keyed-reorder-1000",
      reorder
    );

    items.value = ascending;
    const first = target.querySelector("li");
    if (first?.dataset.id !== "0") {
      throw new Error("The stable keyed reorder benchmark produced the wrong row order.");
    }
  } finally {
    dispose();
  }
});

test("core stable keyed row-data updates without reordering", async ({ bench }) => {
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
  const ascending = createItems("A");
  const updated = createItems("B");
  const items = $state(ascending);
  const dispose = renderToDOM(
    createList(items, {
      stableRows: true,
      trackIndex: false,
      includeIndex: false
    }),
    target
  );
  let changed = false;

  const updateData = () => {
    items.value = changed ? ascending : updated;
    changed = !changed;
    benchmarkSink = target.textContent?.length ?? 0;
  };

  try {
    updateData();
    await run(
      "update data in 1,000 stable keyed rows without reordering",
      "core-dom-stable-keyed-data-update-1000",
      updateData
    );

    items.value = updated;
    if (!target.textContent?.includes("B-row-0")) {
      throw new Error("The stable keyed data-update benchmark did not update row text.");
    }
  } finally {
    dispose();
  }
});

test("core stable keyed reorder and row-data updates", async ({ bench }) => {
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
  const ascending = createItems("A");
  const descending = createItems("B").reverse();
  const items = $state(ascending);
  const dispose = renderToDOM(
    createList(items, {
      stableRows: true,
      trackIndex: true,
      includeIndex: true
    }),
    target
  );
  let reversed = false;

  const update = () => {
    items.value = reversed ? ascending : descending;
    reversed = !reversed;
    benchmarkSink = target.textContent?.length ?? 0;
  };

  try {
    update();
    await run(
      "reverse and update 1,000 stable keyed rows",
      "core-dom-stable-keyed-reorder-and-update-1000",
      update
    );

    if (target.querySelectorAll("li").length !== 1_000) {
      throw new Error("The stable keyed update benchmark lost list rows.");
    }
  } finally {
    dispose();
  }
});

test("core dynamic keyed row reconstruction", async ({ bench }) => {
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
  const items = $state(createItems("A"));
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
      "rebuild and reverse 1,000 dynamic keyed rows",
      "core-dom-dynamic-keyed-rebuild-and-reorder-1000",
      update
    );

    if (target.querySelectorAll("li").length !== 1_000) {
      throw new Error("The dynamic keyed row benchmark lost list rows.");
    }
  } finally {
    dispose();
  }
});
