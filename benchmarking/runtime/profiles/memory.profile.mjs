import { JSDOM } from "jsdom";
import { memoryUsage } from "node:process";
import inspector from "node:inspector";

const DEFAULT_ROW_COUNTS = [100, 500, 1_000, 2_000, 5_000];
const DEFAULT_SAMPLE_COUNT = 5;
const DEFAULT_CYCLE_ROW_COUNT = 1_000;
const DEFAULT_CYCLE_COUNT = 10;
const MIB = 1024 * 1024;

function readPositiveIntegerOption(name, fallback) {
  const argument = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (!argument) return fallback;

  const value = Number(argument.slice(name.length + 3));
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("--" + name + " must be a positive safe integer.");
  }

  return value;
}

function readPositiveIntegerListOption(name, fallback) {
  const argument = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (!argument) return fallback;

  const values = argument.slice(name.length + 3).split(",").map(Number);
  if (
    values.length === 0 ||
    values.some((value) => !Number.isSafeInteger(value) || value < 1)
  ) {
    throw new Error(
      "--" + name + " must be a comma-separated list of positive safe integers.",
    );
  }

  return [...new Set(values)].sort((a, b) => a - b);
}

function roundMiB(bytes) {
  return Number((bytes / MIB).toFixed(2));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function snapshotMemory() {
  const usage = memoryUsage();
  return { heapUsed: usage.heapUsed, rss: usage.rss };
}

async function nextTurn() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function collectGarbage() {
  for (let pass = 0; pass < 3; pass++) {
    globalThis.gc();
    await nextTurn();
  }
}

function createItems(rowCount) {
  return Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    value: index + 1,
  }));
}

function createDOMOnlyRowsView(rowCount) {
  const items = createItems(rowCount);
  const main = document.createElement("div");
  main.className = "max-h-[70vh] overflow-auto rounded-box border border-base-300";
  main._memoryProfileItems = items;

  const table = document.createElement("table");
  table.className = "table table-sm table-zebra";
  const head = document.createElement("thead");
  head.className = "sticky top-0 z-10";
  const headerRow = document.createElement("tr");
  const idHeader = document.createElement("th");
  idHeader.className = "w-24";
  const valueHeader = document.createElement("th");
  idHeader.textContent = "ID";
  valueHeader.textContent = "Value";
  headerRow.append(idHeader, valueHeader);
  head.append(headerRow);

  const body = document.createElement("tbody");
  for (const item of items) {
    const row = document.createElement("tr");
    const idCell = document.createElement("td");
    idCell.className = "font-mono";
    idCell.textContent = String(item.id);

    const valueCell = document.createElement("td");
    valueCell.textContent = "Hi key-" + item.value;

    row.append(idCell, valueCell);
    body.append(row);
  }

  table.append(head, body);
  main.append(table);
  return main;
}

function createVynnRowsView(runtime, rowCount, mode = "keyed") {
  const Page = mode === "positional" ? runtime.PositionalRowsPage : runtime.RowsPage;
  return Page({ rowCount });
}

function mountDOMOnly(createView, mountPoint) {
  const view = createView();
  mountPoint.append(view);
  return () => view.remove();
}

function mountVynn(runtime, createView, mountPoint) {
  return runtime.renderToDOM(createView, mountPoint);
}

function createSolidTemplates() {
  const tableTemplate = document.createElement("template");
  tableTemplate.innerHTML =
    '<div class="max-h-[70vh] overflow-auto rounded-box border border-base-300">' +
    '<table class="table table-sm table-zebra"><thead class="sticky top-0 z-10">' +
    '<tr><th class="w-24">ID</th><th>Value</th></tr></thead><tbody></tbody></table></div>';

  const rowTemplate = document.createElement("template");
  rowTemplate.innerHTML = '<tr><td class="font-mono"></td><td></td></tr>';

  const table = tableTemplate.content.firstElementChild;
  const row = rowTemplate.content.firstElementChild;
  if (!table || !row) throw new Error("Failed to initialize Solid memory templates.");

  return { table, row };
}

function createSolidRowsView(solid, templates, rowCount) {
  const [rows] = solid.createStore(createItems(rowCount));
  const main = templates.table.cloneNode(true);
  const body = main.querySelector("tbody");
  if (!body) throw new Error("Solid memory template is missing tbody.");

  const SolidRowItem = ({ row }) => {
    const element = templates.row.cloneNode(true);
    const idCell = element.children.item(0);
    const valueCell = element.children.item(1);
    if (!idCell || !valueCell) throw new Error("Solid memory row template is missing a cell.");

    solid.createRenderEffect(
      () => String(row.id),
      (value) => { idCell.textContent = value; },
    );
    solid.createRenderEffect(
      () => "Hi key-" + row.value,
      (value) => { valueCell.textContent = value; },
    );

    return element;
  };

  const list = solid.createComponent(solid.For, {
    get each() { return rows; },
    children: (row) => solid.createComponent(SolidRowItem, { row }),
  });

  const marker = document.createTextNode("");
  body.appendChild(marker);
  let previousNodes = [];

  solid.createRenderEffect(
    () => list(),
    (nextNodes) => {
      const nextSet = new Set(nextNodes);
      for (const previous of previousNodes) {
        if (!nextSet.has(previous) && previous.parentNode === body) {
          body.removeChild(previous);
        }
      }

      let cursor = body.firstChild;
      for (const node of nextNodes) {
        if (node === cursor) {
          cursor = cursor?.nextSibling ?? null;
        } else {
          body.insertBefore(node, cursor && cursor !== marker ? cursor : marker);
        }
      }

      while (cursor && cursor !== marker) {
        const next = cursor.nextSibling;
        body.removeChild(cursor);
        cursor = next;
      }

      previousNodes = nextNodes;
    },
  );

  return main;
}

function mountSolid(solid, createView, mountPoint) {
  let dispose;
  solid.createRoot((disposeRoot) => {
    dispose = disposeRoot;
    mountPoint.appendChild(createView());
  });

  solid.flush?.();
  return () => {
    dispose();
    mountPoint.textContent = "";
  };
}

function assertRenderedRows(mountPoint, rowCount, context) {
  const rows = mountPoint.querySelectorAll("tbody > tr");
  if (rows.length !== rowCount) {
    throw new Error(
      context + ": expected " + rowCount.toLocaleString() +
        " rendered rows, found " + rows.length + ".",
    );
  }

  const firstCells = rows[0]?.querySelectorAll("td");
  const lastCells = rows[rows.length - 1]?.querySelectorAll("td");
  if (
    firstCells?.length !== 2 ||
    firstCells[0].textContent !== "1" ||
    firstCells[1].textContent !== "Hi key-1" ||
    lastCells?.length !== 2 ||
    lastCells[0].textContent !== String(rowCount) ||
    lastCells[1].textContent !== "Hi key-" + rowCount
  ) {
    throw new Error(context + ": the first or last table row did not render the expected values.");
  }
}

async function profileSample(createView, mountView, rowCount, verify = true) {
  await collectGarbage();
  const before = snapshotMemory();

  const mountPoint = document.createElement("div");
  mountPoint.dataset.memoryProfileMount = "";
  document.body.append(mountPoint);

  let unmount = mountView(() => createView(rowCount), mountPoint);
  await nextTurn();

  if (verify) assertRenderedRows(mountPoint, rowCount, "Component render");

  await collectGarbage();
  const mounted = snapshotMemory();

  unmount();
  unmount = undefined;

  if (mountPoint.childNodes.length !== 0) {
    throw new Error("Unmount left DOM nodes attached to the memory-profile mount point.");
  }

  mountPoint.remove();
  await nextTurn();
  await collectGarbage();

  const disposed = snapshotMemory();
  return { before, mounted, disposed };
}

function getMedianDelta(samples, phase, metric) {
  return median(samples.map((sample) => sample[phase][metric] - sample.before[metric]));
}

async function profileRowCount(runtime, solid, solidTemplates, rowCount, sampleCount, mode) {
  const domSamples = [];
  const vynnSamples = [];
  const solidSamples = [];

  for (let index = 0; index < sampleCount; index++) {
    const measureDOM = () =>
      profileSample(
        createDOMOnlyRowsView,
        (createView, mountPoint) => mountDOMOnly(createView, mountPoint),
        rowCount,
      );
    const measureVynn = () =>
      profileSample(
        (count) => createVynnRowsView(runtime, count, mode),
        (createView, mountPoint) => mountVynn(runtime, createView, mountPoint),
        rowCount,
      );
    const measureSolid = () =>
      profileSample(
        (count) => createSolidRowsView(solid, solidTemplates, count),
        (createView, mountPoint) => mountSolid(solid, createView, mountPoint),
        rowCount,
      );

    // Rotate the order to reduce systematic warm-up and allocator bias.
    const order = index % 3;
    if (order === 0) {
      domSamples.push(await measureDOM());
      vynnSamples.push(await measureVynn());
      if (mode === "keyed") solidSamples.push(await measureSolid());
    } else if (order === 1) {
      if (mode === "keyed") solidSamples.push(await measureSolid());
      domSamples.push(await measureDOM());
      vynnSamples.push(await measureVynn());
    } else {
      vynnSamples.push(await measureVynn());
      if (mode === "keyed") solidSamples.push(await measureSolid());
      domSamples.push(await measureDOM());
    }
  }

  const domLiveHeap = getMedianDelta(domSamples, "mounted", "heapUsed");
  const vynnLiveHeap = getMedianDelta(vynnSamples, "mounted", "heapUsed");
  const vynnDisposedHeap = getMedianDelta(vynnSamples, "disposed", "heapUsed");
  const vynnLiveRss = getMedianDelta(vynnSamples, "mounted", "rss");
  const vynnDisposedRss = getMedianDelta(vynnSamples, "disposed", "rss");
  const vynnOverDOM = vynnLiveHeap - domLiveHeap;
  const result = {
    rows: rowCount,
    "DOM-only heap MiB": roundMiB(domLiveHeap),
    "Vynn component heap MiB": roundMiB(vynnLiveHeap),
    "Vynn component heap bytes/row": Math.round(vynnLiveHeap / rowCount),
    "Vynn over DOM MiB": roundMiB(vynnOverDOM),
    "Vynn over DOM bytes/row": Math.round(vynnOverDOM / rowCount),
    "Vynn residual heap MiB": roundMiB(vynnDisposedHeap),
    "Vynn live RSS MiB": roundMiB(vynnLiveRss),
    "Vynn residual RSS MiB": roundMiB(vynnDisposedRss),
  };

  if (solidSamples.length > 0) {
    const solidLiveHeap = getMedianDelta(solidSamples, "mounted", "heapUsed");
    const solidDisposedHeap = getMedianDelta(solidSamples, "disposed", "heapUsed");
    const solidOverDOM = solidLiveHeap - domLiveHeap;
    result["Solid component heap MiB"] = roundMiB(solidLiveHeap);
    result["Solid over DOM MiB"] = roundMiB(solidOverDOM);
    result["Solid over DOM bytes/row"] = Math.round(solidOverDOM / rowCount);
    result["Solid residual heap MiB"] = roundMiB(solidDisposedHeap);
    result["Vynn/Solid framework overhead"] = Number((vynnOverDOM / solidOverDOM).toFixed(2));
  }

  return result;
}

async function profileVynnAllocations(runtime, rowCount, mode) {
  await collectGarbage();

  const session = new inspector.Session();
  session.connect();

  const post = (method, params = {}) =>
    new Promise((resolve, reject) => {
      session.post(method, params, (error, result) => {
        if (error) reject(error);
        else resolve(result);
      });
    });

  let samplingStarted = false;
  let samplingStopped = false;
  let unmount;
  let profile;

  try {
    await post("HeapProfiler.enable");
    await post("HeapProfiler.startSampling", { samplingInterval: 1024 });
    samplingStarted = true;

    const mountPoint = document.createElement("div");
    mountPoint.dataset.allocationProfileMount = "";
    document.body.append(mountPoint);

    unmount = mountVynn(
      runtime,
      () => createVynnRowsView(runtime, rowCount, mode),
      mountPoint,
    );
    await nextTurn();
    assertRenderedRows(mountPoint, rowCount, "Allocation profile");

    const result = await post("HeapProfiler.stopSampling");
    samplingStopped = true;
    profile = result.profile;

    unmount();
    unmount = undefined;

    if (mountPoint.childNodes.length !== 0) {
      throw new Error("Allocation profiling left DOM nodes attached after unmount.");
    }
    mountPoint.remove();
  } finally {
    if (unmount) unmount();
    if (samplingStarted && !samplingStopped) {
      try {
        await post("HeapProfiler.stopSampling");
      } catch {
        // Preserve the original profiling or rendering failure.
      }
    }
    session.disconnect();
  }

  const totals = new Map();

  const visit = (node, parents = []) => {
    const frame = node.callFrame;
    const stack = frame
      ? [
          ...parents,
          (frame.functionName || "(anonymous)") + "@" +
            (frame.url || "(runtime)") + ":" +
            (frame.lineNumber + 1) + ":" + (frame.columnNumber + 1),
        ]
      : parents;

    if (node.selfSize > 0 && frame) {
      // Keep the caller chain so generic constructors such as Set and Map can
      // be attributed to the Vynn operation that caused their allocation.
      const stackKey = stack.slice(-8).reverse().join("\\n  <- ");
      const current = totals.get(stackKey) ?? {
        allocationSite: stack[0],
        stack: stackKey,
        allocatedBytes: 0,
      };
      current.allocatedBytes += node.selfSize;
      totals.set(stackKey, current);
    }

    for (const child of node.children ?? []) visit(child, stack);
  };

  visit(profile.head);

  const top = [...totals.values()]
    .sort((left, right) => right.allocatedBytes - left.allocatedBytes)
    .slice(0, 35)
    .map((entry) => ({
      allocationSite: entry.allocationSite,
      stack: entry.stack,
      "sampled allocated MiB": roundMiB(entry.allocatedBytes),
    }));

  console.log(
    "\\nVynn allocation profile: " + rowCount.toLocaleString() +
      " component rows, 1 KiB sampling interval",
  );
  console.log(
    "Sampled allocations are grouped by allocation stack leaf. The values are statistical estimates, " +
      "not exact retained-heap sizes; use them to identify hot allocation sites.",
  );
  console.table(top);
}

async function profileRepeatedCycles(runtime, rowCount, cycleCount, mode) {
  await collectGarbage();
  const baseline = snapshotMemory();
  const cycles = [];

  for (let index = 0; index < cycleCount; index++) {
    const mountPoint = document.createElement("div");
    mountPoint.dataset.memoryProfileMount = "";
    document.body.append(mountPoint);

    let unmount = mountVynn(
      runtime,
      () => createVynnRowsView(runtime, rowCount, mode),
      mountPoint,
    );
    await nextTurn();

    assertRenderedRows(mountPoint, rowCount, "Cycle " + (index + 1));

    await collectGarbage();
    const mounted = snapshotMemory();

    unmount();
    unmount = undefined;

    if (mountPoint.childNodes.length !== 0) {
      throw new Error("Cycle " + (index + 1) + ": unmount left DOM nodes attached.");
    }

    mountPoint.remove();
    await nextTurn();
    await collectGarbage();

    const disposed = snapshotMemory();
    cycles.push({
      cycle: index + 1,
      "live heap MiB": roundMiB(mounted.heapUsed - baseline.heapUsed),
      "residual heap MiB": roundMiB(disposed.heapUsed - baseline.heapUsed),
      "live RSS MiB": roundMiB(mounted.rss - baseline.rss),
      "residual RSS MiB": roundMiB(disposed.rss - baseline.rss),
    });
  }

  console.log(
    "\nRepeated Vynn component mount/unmount: " + rowCount.toLocaleString() +
      " rows x " + cycleCount + " cycles",
  );
  console.table(cycles);

  const comparisonCount = Math.min(3, cycles.length);
  const earlyResidual = median(
    cycles.slice(0, comparisonCount).map((cycle) => cycle["residual heap MiB"]),
  );
  const lateResidual = median(
    cycles.slice(-comparisonCount).map((cycle) => cycle["residual heap MiB"]),
  );

  console.log("  Early residual heap median: " + earlyResidual.toFixed(2) + " MiB");
  console.log("  Late residual heap median:  " + lateResidual.toFixed(2) + " MiB");
  console.log("  Late minus early:           " + (lateResidual - earlyResidual).toFixed(2) + " MiB");
}

async function main() {
  if (typeof globalThis.gc !== "function") {
    throw new Error(
      "Garbage collection is unavailable. Run this script with node --expose-gc.",
    );
  }

  const rowCounts = readPositiveIntegerListOption("rows", DEFAULT_ROW_COUNTS);
  const sampleCount = readPositiveIntegerOption("samples", DEFAULT_SAMPLE_COUNT);
  const cycleRowCount = readPositiveIntegerOption("cycle-rows", DEFAULT_CYCLE_ROW_COUNT);
  const cycleCount = readPositiveIntegerOption("cycles", DEFAULT_CYCLE_COUNT);

  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    Document: dom.window.Document,
    DocumentFragment: dom.window.DocumentFragment,
    Text: dom.window.Text,
    Comment: dom.window.Comment,
    HTMLElement: dom.window.HTMLElement,
    HTMLTemplateElement: dom.window.HTMLTemplateElement,
    MutationObserver: dom.window.MutationObserver,
    DOMParser: dom.window.DOMParser,
    NodeFilter: dom.window.NodeFilter,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
  });

  // Load Solid before collecting any per-workload deltas. The isolated package
  // is installed by the renderer workflow beside this script.
  const solidModuleUrl = new URL("../.cache/solid/node_modules/solid-js/dist/solid.js", import.meta.url);
  const solid = await import(solidModuleUrl.href);
  for (const name of ["createComponent", "createRenderEffect", "createRoot", "createStore", "For"]) {
    if (typeof solid[name] !== "function") {
      throw new Error("The isolated Solid runtime is missing " + name + ".");
    }
  }
  const solidTemplates = createSolidTemplates();

  // Measure module evaluation separately. The compiled RowItem and RowsPage
  // declare their reusable $template factories at module scope.
  await collectGarbage();
  const beforeRuntimeImport = snapshotMemory();
  const runtime = await import("../.cache/vynn-runtime-bench/runtime.js");
  await collectGarbage();
  const afterRuntimeImport = snapshotMemory();

  const runtimeInitialization = {
    heapUsed: afterRuntimeImport.heapUsed - beforeRuntimeImport.heapUsed,
    rss: afterRuntimeImport.rss - beforeRuntimeImport.rss,
  };

  if (
    typeof runtime.RowsPage !== "function" ||
    typeof runtime.PositionalRowsPage !== "function"
  ) {
    throw new Error("The runtime build did not export both keyed and positional row components.");
  }

  try {
    // The first render materializes the markup behind the hoisted template
    // factories. This captures lazy parsing/cache creation and the first clone.
    const firstComponentRender = await profileSample(
      (count) => createVynnRowsView(runtime, count),
      (createView, mountPoint) => mountVynn(runtime, createView, mountPoint),
      1,
      false,
    );

    // Warm the DOM-only path and the already-materialized component templates.
    await profileSample(
      createDOMOnlyRowsView,
      (createView, mountPoint) => mountDOMOnly(createView, mountPoint),
      10,
      false,
    );
    await profileSample(
      (count) => createVynnRowsView(runtime, count),
      (createView, mountPoint) => mountVynn(runtime, createView, mountPoint),
      10,
      false,
    );
    await profileSample(
      (count) => createSolidRowsView(solid, solidTemplates, count),
      (createView, mountPoint) => mountSolid(solid, createView, mountPoint),
      10,
      false,
    );
    await collectGarbage();

    console.log("\nOne-time initialization and first template materialization");
    console.table([
      {
        phase: "Runtime module import (includes hoisted $template factories)",
        "heap delta MiB": roundMiB(runtimeInitialization.heapUsed),
        "RSS delta MiB": roundMiB(runtimeInitialization.rss),
      },
      {
        phase: "Cold first component mount (1 row; lazy template parsing/cache)",
        "heap delta MiB": roundMiB(
          firstComponentRender.mounted.heapUsed - firstComponentRender.before.heapUsed,
        ),
        "RSS delta MiB": roundMiB(
          firstComponentRender.mounted.rss - firstComponentRender.before.rss,
        ),
        "residual heap MiB": roundMiB(
          firstComponentRender.disposed.heapUsed - firstComponentRender.before.heapUsed,
        ),
      },
    ]);

    for (const mode of ["keyed", "positional"]) {
      const results = [];
      for (const rowCount of rowCounts) {
        results.push(await profileRowCount(runtime, solid, solidTemplates, rowCount, sampleCount, mode));
      }

      console.log(
        "\\nVynn " + mode + " component memory profile: " +
          rowCounts.map((count) => count.toLocaleString()).join(", ") +
          " rows, " + sampleCount + " samples per workload",
      );
      console.log(
        "Both modes use the same $store data shape, compiled RowItem component, templates, and table DOM. " +
          (mode === "keyed"
            ? "The keyed workload supplies key={row.id}."
            : "The positional workload omits the JSX key and uses array indexes as row identity."),
      );
      console.log(
        mode === "keyed"
          ? "Solid 2.0.5 uses the same store shape, keyed For rows, two text effects per row, and matching DOM structure."
          : "The DOM-only control creates the matching table structure and row text without Vynn runtime paths.",
      );
      console.log("\\nMedian heap and RSS deltas (MiB unless noted)");
      console.table(results);

      await profileVynnAllocations(runtime, cycleRowCount, mode);
      await profileRepeatedCycles(runtime, cycleRowCount, cycleCount, mode);
    }

    console.log(
      "\\nHeap values are V8 process measurements after forced GC. The keyed Vynn/Solid comparison uses " +
        "the same row data, two text effects per row, cached templates, and matching DOM structure. " +
        "Framework overhead is each framework's mounted heap minus the DOM-only control. This excludes " +
        "one-time module initialization and is not an exact per-object retained-size measurement. " +
        "RSS includes Node, jsdom, and allocator overhead, not browser-native DOM memory.",
    );
  } finally {
    dom.window.close();
    await collectGarbage();
  }
}

await main();
