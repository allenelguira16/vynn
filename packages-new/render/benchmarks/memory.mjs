import { JSDOM } from "jsdom";
import {
  createOwner,
  createStateValue,
  disposeOwner,
  runWithOwner
} from "@vynn/reactivity";
import { eachBlock, templateEffect } from "../dist/index.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  Text: dom.window.Text,
  Comment: dom.window.Comment,
  DocumentFragment: dom.window.DocumentFragment,
  MutationObserver: dom.window.MutationObserver
});

const forceGC = () => {
  if (typeof globalThis.gc === "function") {
    for (let index = 0; index < 3; index++) globalThis.gc();
  }
};

const median = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

async function runScenario(count) {
  forceGC();
  const baselineHeap = process.memoryUsage().heapUsed;
  const container = document.createElement("div");
  document.body.appendChild(container);

  const items = createStateValue(Array.from({ length: count }, (_, index) => ({
    id: index,
    label: "row-" + index
  })));
  const owner = createOwner(null, { identity: false });

  const mountStart = performance.now();
  const block = runWithOwner(owner, () => eachBlock(
    container,
    () => items.value,
    getItem => {
      const row = document.createElement("div");
      row.className = "row";
      templateEffect(() => {
        row.textContent = getItem().label;
      });
      return row;
    },
    {
      key: item => item.id,
      trackItem: true,
      trackIndex: false
    }
  ));
  const mountMs = performance.now() - mountStart;

  forceGC();
  const afterMountHeap = process.memoryUsage().heapUsed;

  const updateStart = performance.now();
  const changed = items.value.map(item => ({
    id: item.id,
    label: item.label + "-updated"
  }));
  items.value = changed;
  items.value = changed.slice().reverse();
  const keyedUpdateMs = performance.now() - updateStart;

  const updateHeap = process.memoryUsage().heapUsed;

  block.dispose();
  disposeOwner(owner);
  container.remove();
  forceGC();

  const afterDisposeHeap = process.memoryUsage().heapUsed;
  return {
    rows: count,
    mountMs: Number(mountMs.toFixed(3)),
    keyedUpdateMs: Number(keyedUpdateMs.toFixed(3)),
    heapDeltaBytes: Math.max(0, afterMountHeap - baselineHeap),
    heapBytesPerRow: Number(Math.max(0, afterMountHeap - baselineHeap) / count).toFixed(1),
    postUpdateHeapDeltaBytes: Math.max(0, updateHeap - afterMountHeap),
    retainedHeapAfterDisposeBytes: Math.max(0, afterDisposeHeap - baselineHeap)
  };
}

const sizes = process.argv.slice(2).map(Number).filter(Number.isFinite);
const rowCounts = sizes.length ? sizes : [100, 1_000, 5_000];
const results = [];
for (const count of rowCounts) {
  const runs = [];
  for (let iteration = 0; iteration < 3; iteration++) {
    runs.push(await runScenario(count));
  }
  results.push({
    rows: count,
    mountMsMedian: median(runs.map(run => run.mountMs)),
    keyedUpdateMsMedian: median(runs.map(run => run.keyedUpdateMs)),
    heapBytesPerRowMedian: median(runs.map(run => Number(run.heapBytesPerRow))),
    retainedHeapAfterDisposeBytesMedian: median(runs.map(run => run.retainedHeapAfterDisposeBytes)),
    runs
  });
}

console.log(JSON.stringify({
  runtime: process.version,
  measurement: "Node/V8 heap with jsdom; excludes browser-native DOM allocations",
  gcAvailable: typeof globalThis.gc === "function",
  results
}, null, 2));
