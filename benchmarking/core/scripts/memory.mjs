import { JSDOM } from "jsdom";

if (typeof globalThis.gc !== "function") {
  throw new Error(
    "Run this script with --expose-gc. Use: pnpm --filter ./benchmarking/core memory"
  );
}

function collectGarbage() {
  for (let index = 0; index < 3; index++) {
    globalThis.gc();
  }
}

const dom = new JSDOM("<!doctype html><html><body></body></html>");

Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement
});

const {
  $for,
  $insert,
  $state,
  renderToDOM
} = await import("../.cache/vynn-core-bench/core-runtime.js");

function mountRows(count, stableRows) {
  const target = document.createElement("main");
  const items = $state(
    Array.from({ length: count }, (_, id) => ({
      id,
      label: `row-${id}`
    }))
  );

  const dispose = renderToDOM(() => {
    const list = document.createElement("ul");

    $insert(
      list,
      () =>
        $for(
          () => items.value,
          item => {
            const row = document.createElement("li");
            row.dataset.id = String(item.value.id);
            $insert(row, () => item.value.label);
            return row;
          },
          item => item.id,
          false,
          stableRows,
          false
        )
    );

    return list;
  }, target);

  const renderedRows = target.querySelectorAll("li").length;
  if (renderedRows !== count) {
    dispose();
    throw new Error(
      `Expected ${count} rows, but the core rendered ${renderedRows}.`
    );
  }

  return () => {
    dispose();
    target.remove();
    items.value = [];
  };
}

function measure(count, stableRows) {
  collectGarbage();
  const baselineHeap = process.memoryUsage().heapUsed;

  let release = mountRows(count, stableRows);
  collectGarbage();

  const mountedHeap = process.memoryUsage().heapUsed;

  release();
  release = undefined;
  collectGarbage();

  const disposedHeap = process.memoryUsage().heapUsed;

  return {
    rowMode: stableRows ? "stable" : "dynamic range",
    rows: count,
    mountedHeapDeltaKB: Math.round((mountedHeap - baselineHeap) / 1024),
    retainedHeapDeltaKB: Math.round((disposedHeap - baselineHeap) / 1024)
  };
}

let warmup = mountRows(100, true);
warmup();
warmup = undefined;
collectGarbage();

const results = [
  measure(1_000, true),
  measure(5_000, true),
  measure(1_000, false),
  measure(5_000, false)
];

console.log("\n@vynn/core retained heap diagnostics (Node + jsdom)");
console.table(results);
console.log(
  "Heap deltas are measured after forced GC. Retained values are diagnostic, not a browser memory profile."
);

dom.window.close();
