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

const { $for, $insert, $state, renderToDOM } = await import(
  "../.cache/vynn-core-bench/core-runtime.js"
);
const {
  createComponent,
  createEffect,
  createSignal,
  For,
  render
} = await import("../.cache/solidjs-bench/solid-runtime.js");

function createItems(count) {
  return Array.from({ length: count }, (_, id) => ({
    id,
    label: `row-${id}`
  }));
}

function mountVynnRows(count, stableRows) {
  const target = document.createElement("main");
  const items = $state(createItems(count));

  const dispose = renderToDOM(() => {
    const list = document.createElement("ul");
    $insert(
      list,
      () =>
        $for(
          () => items.value,
          item => {
            const row = document.createElement("li");
            row.dataset.id = String(item.id);
            $insert(row, () => item.label);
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

  const rows = target.querySelectorAll("li");
  if (
    rows.length !== count ||
    rows[0]?.dataset.id !== "0" ||
    rows[0]?.textContent !== "row-0" ||
    rows[count - 1]?.dataset.id !== String(count - 1) ||
    rows[count - 1]?.textContent !== `row-${count - 1}`
  ) {
    dispose();
    throw new Error("The Vynn memory fixture did not render direct keyed items correctly.");
  }

  return () => {
    dispose();
    target.remove();
    items.value = [];
  };
}

function mountSolidRows(count) {
  const target = document.createElement("main");
  const [items] = createSignal(createItems(count));

  const dispose = render(
    () =>
      createComponent(For, {
        get each() {
          return items();
        },
        keyed: item => item.id,
        children: item => {
          const row = document.createElement("li");
          row.dataset.id = String(item().id);

          const text = document.createTextNode("");
          row.appendChild(text);
          createEffect(
            () => item().label,
            value => {
              text.data = value;
            }
          );
          return row;
        }
      }),
    target
  );

  const rows = target.querySelectorAll("li");
  if (
    rows.length !== count ||
    rows[0]?.dataset.id !== "0" ||
    rows[0]?.textContent !== "row-0" ||
    rows[count - 1]?.dataset.id !== String(count - 1) ||
    rows[count - 1]?.textContent !== `row-${count - 1}`
  ) {
    dispose();
    throw new Error("The Solid memory fixture did not render all keyed rows correctly.");
  }

  return () => {
    dispose();
    target.remove();
  };
}

function measure(runtime, count, mount) {
  collectGarbage();
  const baselineHeap = process.memoryUsage().heapUsed;

  let release = mount(count);
  collectGarbage();
  const mountedHeap = process.memoryUsage().heapUsed;

  release();
  release = undefined;
  collectGarbage();
  const disposedHeap = process.memoryUsage().heapUsed;

  return {
    runtime,
    rows: count,
    mountedHeapDeltaKB: Math.round((mountedHeap - baselineHeap) / 1024),
    retainedHeapDeltaKB: Math.round((disposedHeap - baselineHeap) / 1024)
  };
}

let warmupVynn = mountVynnRows(100, true);
warmupVynn();
warmupVynn = undefined;

let warmupSolid = mountSolidRows(100);
warmupSolid();
warmupSolid = undefined;
collectGarbage();

const results = [
  measure("Vynn stable keyed rows", 1_000, count =>
    mountVynnRows(count, true)
  ),
  measure("Solid 2.0 keyed For", 1_000, mountSolidRows),
  measure("Vynn stable keyed rows", 5_000, count =>
    mountVynnRows(count, true)
  ),
  measure("Solid 2.0 keyed For", 5_000, mountSolidRows),
  measure("Vynn dynamic row ranges", 1_000, count =>
    mountVynnRows(count, false)
  ),
  measure("Vynn dynamic row ranges", 5_000, count =>
    mountVynnRows(count, false)
  )
];

console.log("\nKeyed-row retained heap diagnostics (Node + jsdom)");
console.table(results);
console.log(
  "Heap deltas are measured after forced GC. Solid is compared with Vynn's stable-row mode; dynamic row ranges are Vynn-only because Solid's keyed For preserves row identity."
);

dom.window.close();
