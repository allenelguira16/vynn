import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import inspector from "node:inspector";

import {
  createComponent,
  createRenderEffect,
  createSignal,
  createStore,
  For,
  flush,
} from "solid-js";
import * as solidRuntime from "solid-js";

const solidRuntimeWithOwnership = solidRuntime as typeof solidRuntime & {
  createRoot: (init: (dispose: () => void) => void) => void;
  onCleanup: (cleanup: () => void) => void;
};
const createRoot = solidRuntimeWithOwnership.createRoot;
const onCleanup = solidRuntimeWithOwnership.onCleanup;

// mapArray is available in the pinned Solid 2 runtime, but its 2.0.5
// declaration is not re-exported from the package's public type surface.
const solidMapArray = (solidRuntime as unknown as {
  mapArray<T, U>(
    list: () => readonly T[] | undefined | null | false,
    map: (item: () => T, index: number) => U,
    options: { keyed: false },
  ): () => U[];
}).mapArray;
import { template } from "@solidjs/web";
import { describe, it } from "vitest";

import * as vynnRuntime from "../.cache/vynn-runtime-bench/runtime.js";

type Row = {
  id: number;
  value: number;
};

type Harness = {
  App: () => Node;
  updateOne(): void;
  updateAll(): void;
  reverse(): void;
  append(count: number): void;
  removeFirst(count: number): Row[];
  removeLast(count: number): Row[];
  prepend(items: Row[]): void;
  appendRows(items: Row[]): void;
  readonly length: number;
  readonly firstRow: Row | undefined;
  readonly middleRow: Row | undefined;
  readonly lastRow: Row | undefined;
  readonly disposedRows?: number;
};

type Framework = {
  name: "Vynn" | "Solid 2.0";
  create(rowCount: number): Harness;
  mount(harness: Harness, host: HTMLDivElement): () => void;
  flush(): void;
};

type Measurement = {
  framework: Framework["name"];
  scenario: string;
  rows: number;
  medianMs: number;
  p95Ms: number;
  minMs: number;
  samples: number;
};

const WARMUP_SAMPLES = 3;
const MEASURED_SAMPLES = 9;
const MOUNT_ROW_COUNTS = [100, 1_000, 5_000] as const;
const UPDATE_ROW_COUNT = 1_000;
const LIST_DELTA = 100;

const vynn = vynnRuntime as typeof vynnRuntime & {
  createRendererHarness(rowCount: number): Harness;
  createPositionalRendererHarness(rowCount: number): Harness;
  renderToDOM(App: () => Node, host: Element): () => void;
};

const solidTable = template("<table><tbody></tbody></table>");
const solidRow = template("<tr><td></td><td></td></tr>");

function SolidRowItem({
  row,
  onDispose,
}: {
  row: Row;
  onDispose?: () => void;
}): Element {
  if (onDispose) onCleanup(onDispose);

  const element = solidRow();
  const idCell = element.children.item(0);
  const valueCell = element.children.item(1);

  if (!idCell || !valueCell) {
    throw new Error("Solid benchmark row template is missing a cell.");
  }

  createRenderEffect(
    () => String(row.id),
    (value) => {
      idCell.textContent = value;
    },
  );
  createRenderEffect(
    () => "Hi key-" + row.value,
    (value) => {
      valueCell.textContent = value;
    },
  );

  return element;
}

function createSolidHarness(rowCount: number, trackDisposal = false): Harness {
  let disposedRows = 0;
  let rows: Row[] = [];
  let getRowOrder: () => number[] = () => [];
  let setRowOrder: (next: number[]) => void = () => {};
  let mutateRows: (recipe: (draft: Row[]) => void) => void;
  let nextId = rowCount + 1;

  const getRow = (id: number): Row => {
    const row = rows[id - 1];
    if (!row) throw new Error("Solid benchmark row " + id + " was not found.");
    return row;
  };

  const App = (): Element => {
    const [store, setStore] = createStore(createRows(rowCount));
    const [order, setOrder] = createSignal<number[]>(
      Array.from({ length: rowCount }, (_, index) => index + 1),
    );
    rows = store;
    getRowOrder = order;
    setRowOrder = setOrder;
    mutateRows = (recipe) => setStore(recipe);

    const table = solidTable();
    const body = table.querySelector("tbody");

    if (!body) {
      throw new Error("Solid benchmark template is missing its tbody.");
    }

    const list = createComponent(For<number>, {
      get each() {
        return getRowOrder();
      },
      children: (id: number) =>
        createComponent(SolidRowItem, {
          row: getRow(id),
          onDispose: trackDisposal ? () => disposedRows++ : undefined,
        }) as Element,
    }) as () => Node[];

    const marker = document.createTextNode("");
    body.appendChild(marker);

    let previousNodes: Node[] = [];
    createRenderEffect(
      () => list(),
      (nextNodes) => {
        const nextSet = new Set(nextNodes);

        for (const previous of previousNodes) {
          if (!nextSet.has(previous) && previous.parentNode === body) {
            body.removeChild(previous);
          }
        }

        let cursor: Node | null = body.firstChild;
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

    return table;
  };

  return {
    App,
    updateOne(): void {
      const targetId = getRowOrder()[Math.floor(getRowOrder().length / 2)]!;
      mutateRows((draft) => {
        draft[targetId - 1]!.value++;
      });
    },
    updateAll(): void {
      mutateRows((draft) => {
        for (const row of draft) row.value++;
      });
    },
    reverse(): void {
      setRowOrder([...getRowOrder()].reverse());
    },
    append(count: number): void {
      const firstId = nextId;
      mutateRows((draft) => {
        for (let index = 0; index < count; index++) {
          draft.push({ id: nextId, value: nextId });
          nextId++;
        }
      });
      const additions = Array.from({ length: count }, (_, index) => firstId + index);
      setRowOrder([...getRowOrder(), ...additions]);
    },
    appendRows(items: Row[]): void {
      setRowOrder([...getRowOrder(), ...items.map((row) => row.id)]);
    },
    removeFirst(count: number): Row[] {
      const current = getRowOrder();
      const removedIds = current.slice(0, count);
      setRowOrder(current.slice(count));
      return removedIds.map(getRow);
    },
    removeLast(count: number): Row[] {
      const current = getRowOrder();
      const removedIds = current.slice(-count);
      setRowOrder(current.slice(0, -count));
      return removedIds.map(getRow);
    },
    prepend(items: Row[]): void {
      setRowOrder([...items.map((row) => row.id), ...getRowOrder()]);
    },
    get length(): number {
      return getRowOrder().length;
    },
    get firstRow(): Row | undefined {
      const id = getRowOrder()[0];
      return id === undefined ? undefined : getRow(id);
    },
    get middleRow(): Row | undefined {
      const order = getRowOrder();
      const id = order[Math.floor(order.length / 2)];
      return id === undefined ? undefined : getRow(id);
    },
    get lastRow(): Row | undefined {
      const order = getRowOrder();
      const id = order[order.length - 1];
      return id === undefined ? undefined : getRow(id);
    },
    get disposedRows(): number {
      return disposedRows;
    },
  };
}
function SolidUnkeyedRowItem({
  row,
  onDispose,
}: {
  row: () => Row;
  onDispose?: () => void;
}): Element {
  if (onDispose) onCleanup(onDispose);

  const element = solidRow();
  const idCell = element.children.item(0);
  const valueCell = element.children.item(1);

  if (!idCell || !valueCell) {
    throw new Error("Solid positional benchmark row template is missing a cell.");
  }

  createRenderEffect(
    () => String(row().id),
    (value) => {
      idCell.textContent = value;
    },
  );
  createRenderEffect(
    () => "Hi key-" + row().value,
    (value) => {
      valueCell.textContent = value;
    },
  );

  return element;
}

function createSolidUnkeyedHarness(rowCount: number, trackDisposal = false): Harness {
  let disposedRows = 0;
  let rows: Row[] = [];
  let mutateRows: (recipe: (draft: Row[]) => void) => void = () => {};

  const App = (): Element => {
    const [store, setStore] = createStore(createRows(rowCount));
    rows = store;
    mutateRows = (recipe) => setStore(recipe);

    const table = solidTable();
    const body = table.querySelector("tbody");

    if (!body) {
      throw new Error("Solid positional benchmark template is missing its tbody.");
    }

    const list = solidMapArray(
      () => rows,
      (item: () => Row) =>
        createComponent(SolidUnkeyedRowItem, {
          row: item,
          onDispose: trackDisposal ? () => disposedRows++ : undefined,
        }) as Element,
      { keyed: false },
    );

    const marker = document.createTextNode("");
    body.appendChild(marker);

    let previousNodes: Element[] = [];
    createRenderEffect(
      () => list(),
      (nextNodes) => {
        const nextSet = new Set(nextNodes);

        for (const previous of previousNodes) {
          if (!nextSet.has(previous) && previous.parentNode === body) {
            body.removeChild(previous);
          }
        }

        let cursor: Node | null = body.firstChild;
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

    return table;
  };

  return {
    App,
    updateOne(): void {
      const index = Math.floor(rows.length / 2);
      mutateRows((draft) => {
        draft[index]!.value++;
      });
    },
    updateAll(): void {
      mutateRows((draft) => {
        for (const row of draft) row.value++;
      });
    },
    reverse(): void {
      mutateRows((draft) => {
        draft.reverse();
      });
    },
    append(count: number): void {
      mutateRows((draft) => {
        for (let index = 0; index < count; index++) {
          draft.push({ id: rowCount + 1 + index, value: rowCount + 1 + index });
        }
      });
    },
    appendRows(items: Row[]): void {
      mutateRows((draft) => {
        draft.push(...items);
      });
    },
    removeFirst(count: number): Row[] {
      const removed = rows.slice(0, count);
      mutateRows((draft) => {
        draft.splice(0, count);
      });
      return removed;
    },
    removeLast(count: number): Row[] {
      const removed = rows.slice(-count);
      mutateRows((draft) => {
        draft.splice(-count, count);
      });
      return removed;
    },
    prepend(items: Row[]): void {
      mutateRows((draft) => {
        draft.unshift(...items);
      });
    },
    get length(): number {
      return rows.length;
    },
    get firstRow(): Row | undefined {
      return rows[0];
    },
    get middleRow(): Row | undefined {
      return rows[Math.floor(rows.length / 2)];
    },
    get lastRow(): Row | undefined {
      return rows[rows.length - 1];
    },
    get disposedRows(): number {
      return disposedRows;
    },
  };
}

function createRows(rowCount: number): Row[] {
  return Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    value: index + 1,
  }));
}

const positionalFrameworks: Framework[] = [
  {
    name: "Vynn",
    create: (rowCount) => vynn.createPositionalRendererHarness(rowCount),
    mount: (harness, host) => vynn.renderToDOM(harness.App, host),
    flush: () => {},
  },
  {
    name: "Solid 2.0",
    create: (rowCount) => createSolidUnkeyedHarness(rowCount),
    mount: (harness, host) => {
      let dispose!: () => void;
      createRoot((disposeRoot) => {
        dispose = disposeRoot;
        host.appendChild(harness.App());
      });
      return () => {
        dispose();
        host.textContent = "";
      };
    },
    flush,
  },
];

const frameworks: Framework[] = [
  {
    name: "Vynn",
    create: (rowCount) => vynn.createRendererHarness(rowCount),
    mount: (harness, host) => vynn.renderToDOM(harness.App, host),
    flush: () => {},
  },
  {
    name: "Solid 2.0",
    create: (rowCount) => createSolidHarness(rowCount),
    mount: (harness, host) => {
      let dispose!: () => void;

      // Keep the Solid root and all primitives on the same solid-js module
      // instance. The benchmark imports the DOM template factory separately,
      // but does not use a second web-runtime root to own this tree.
      createRoot((disposeRoot) => {
        dispose = disposeRoot;
        host.appendChild(harness.App());
      });

      return () => {
        dispose();
        host.textContent = "";
      };
    },
    flush,
  },
];

function assertRows(host: Element, expectedCount: number, harness: Harness): void {
  if (harness.length !== expectedCount) {
    throw new Error(
      harness.length + " rows exist in " + "the " + harness.length + "-row " +
        "store, expected " + expectedCount + ".",
    );
  }

  const rendered = host.querySelectorAll("tbody > tr");
  if (rendered.length !== expectedCount) {
    throw new Error(
      "Expected " + expectedCount + " rendered rows, received " + rendered.length + ".",
    );
  }

  const sampleIndexes = [
    ["first", 0, harness.firstRow],
    ["middle", Math.floor(expectedCount / 2), harness.middleRow],
    ["last", expectedCount - 1, harness.lastRow],
  ] as const;

  for (const [label, index, expected] of sampleIndexes) {
    const cells = rendered[index]?.querySelectorAll("td");
    if (!expected || cells?.length !== 2) {
      throw new Error("Renderer produced an invalid " + label + " row.");
    }

    const expectedId = String(expected.id);
    const expectedValue = "Hi key-" + expected.value;
    if (
      cells[0]?.textContent !== expectedId ||
      cells[1]?.textContent !== expectedValue
    ) {
      throw new Error(
        "Renderer's " + label + " row is stale or out of order: expected " +
          expectedId + " / " + expectedValue + ", received " +
          cells[0]?.textContent + " / " + cells[1]?.textContent + ".",
      );
    }
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
}

function percentile95(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

function summarize(
  framework: Framework["name"],
  scenario: string,
  rows: number,
  samples: number[],
): Measurement {
  return {
    framework,
    scenario,
    rows,
    medianMs: Number(median(samples).toFixed(3)),
    p95Ms: Number(percentile95(samples).toFixed(3)),
    minMs: Number(Math.min(...samples).toFixed(3)),
    samples: samples.length,
  };
}

async function profileUnmountCPU(
  framework: Framework,
  rowCount: number,
  cycles = 5,
): Promise<{ framework: Framework["name"]; medianUnmountMs: number; topFunctions: Array<{ function: string; sampledMs: number }> }> {
  const session = new inspector.Session();
  const post = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      session.post(method, params, (error, result) => {
        if (error) reject(error);
        else resolve(result);
      });
    });
  const totals = new Map<string, number>();
  const elapsed: number[] = [];

  session.connect();

  try {
    await post("Profiler.enable");
    await post("Profiler.setSamplingInterval", { interval: 100 });

    for (let cycle = 0; cycle < cycles; cycle++) {
      const host = document.createElement("div");
      const harness = framework.create(rowCount);
      const dispose = framework.mount(harness, host);
      framework.flush();
      assertRows(host, rowCount, harness);

      await post("Profiler.start");
      const start = performance.now();
      dispose();
      elapsed.push(performance.now() - start);
      const result = await post("Profiler.stop");
      const profile = result.profile as {
        nodes: Array<{ id: number; callFrame: { functionName: string; url: string; lineNumber: number } }>;
        samples: number[];
        timeDeltas: number[];
      };
      const nodes = new Map(profile.nodes.map((node) => [node.id, node]));

      for (let index = 0; index < profile.samples.length; index++) {
        const node = nodes.get(profile.samples[index]!);
        if (!node) continue;
        const frame = node.callFrame;
        const label =
          (frame.functionName || "(anonymous)") +
          "@" +
          (frame.url ? frame.url.split("/").pop() : "(runtime)") +
          ":" +
          (frame.lineNumber + 1);
        totals.set(label, (totals.get(label) ?? 0) + (profile.timeDeltas[index] ?? 100));
      }

      if (host.childNodes.length !== 0) {
        throw new Error(framework.name + " left nodes during CPU profiling.");
      }
      host.remove();
    }

    await post("Profiler.disable");
  } finally {
    session.disconnect();
  }

  const sorted = [...totals]
    .map(([fn, microseconds]) => ({ function: fn, sampledMs: Number((microseconds / 1000).toFixed(2)) }))
    .sort((left, right) => right.sampledMs - left.sampledMs)
    .slice(0, 16);

  return {
    framework: framework.name,
    medianUnmountMs: Number(median(elapsed).toFixed(3)),
    topFunctions: sorted,
  };
}

function measureMount(
  framework: Framework,
  rowCount: number,
  scenario = "initial mount",
): Measurement {
  const samples: number[] = [];

  for (let iteration = 0; iteration < WARMUP_SAMPLES + MEASURED_SAMPLES; iteration++) {
    const host = document.createElement("div");
    const harness = framework.create(rowCount);

    const start = performance.now();
    const dispose = framework.mount(harness, host);
    framework.flush();
    const elapsed = performance.now() - start;

    assertRows(host, rowCount, harness);
    dispose();

    if (host.childNodes.length !== 0) {
      throw new Error(framework.name + " left DOM nodes behind after unmount.");
    }

    host.remove();

    if (iteration >= WARMUP_SAMPLES) samples.push(elapsed);
  }

  return summarize(framework.name, scenario, rowCount, samples);
}

function measureOperation(
  framework: Framework,
  harness: Harness,
  host: HTMLDivElement,
  scenario: string,
  action: () => void,
  expectedRows = UPDATE_ROW_COUNT,
  restore?: () => void,
  restoreExpectedRows = UPDATE_ROW_COUNT,
): Measurement {
  const samples: number[] = [];

  for (let iteration = 0; iteration < WARMUP_SAMPLES + MEASURED_SAMPLES; iteration++) {
    const start = performance.now();
    action();
    framework.flush();
    const elapsed = performance.now() - start;

    assertRows(host, expectedRows, harness);
    restore?.();
    framework.flush();
    assertRows(host, restoreExpectedRows, harness);

    if (iteration >= WARMUP_SAMPLES) samples.push(elapsed);
  }

  return summarize(framework.name, scenario, UPDATE_ROW_COUNT, samples);
}

function measureUnmount(
  framework: Framework,
  rowCount: number,
  scenario = "unmount",
): Measurement {
  const samples: number[] = [];

  for (let iteration = 0; iteration < WARMUP_SAMPLES + MEASURED_SAMPLES; iteration++) {
    const host = document.createElement("div");
    const harness = framework.create(rowCount);
    const dispose = framework.mount(harness, host);
    framework.flush();
    assertRows(host, rowCount, harness);

    const start = performance.now();
    dispose();
    const elapsed = performance.now() - start;

    if (host.childNodes.length !== 0) {
      throw new Error(framework.name + " left DOM nodes behind after unmount.");
    }

    host.remove();

    if (iteration >= WARMUP_SAMPLES) samples.push(elapsed);
  }

  return summarize(framework.name, scenario, rowCount, samples);
}

function assertSolidOwnershipLifecycle(): void {
  const host = document.createElement("div");
  const harness = createSolidHarness(4, true);
  const disposedCount = () => Number(harness.disposedRows ?? 0);
  const dispose = frameworks[1]!.mount(harness, host);

  if (disposedCount() !== 0) {
    throw new Error("Solid disposed rows before any row was removed.");
  }

  harness.removeFirst(2);
  flush();

  if (disposedCount() !== 2) {
    throw new Error(
      "Solid did not dispose removed keyed rows: expected 2 cleanups, received " +
        disposedCount() + ".",
    );
  }

  dispose();

  if (disposedCount() !== 4) {
    throw new Error(
      "Solid root disposal did not dispose surviving rows: expected 4 total cleanups, received " +
        disposedCount() + ".",
    );
  }

  if (host.childNodes.length !== 0) {
    throw new Error("Solid ownership validation left DOM nodes behind.");
  }
}

function assertSolidUnkeyedOwnershipLifecycle(): void {
  const host = document.createElement("div");
  const harness = createSolidUnkeyedHarness(4, true);
  const disposedCount = () => Number(harness.disposedRows ?? 0);
  const dispose = positionalFrameworks[1]!.mount(harness, host);

  if (disposedCount() !== 0) {
    throw new Error("Solid unkeyed For disposed positional rows before a row was removed.");
  }

  harness.removeFirst(2);
  flush();

  if (disposedCount() !== 2) {
    throw new Error(
      "Solid unkeyed For did not dispose truncated positional rows: expected 2 cleanups, received " +
        disposedCount() + ".",
    );
  }

  dispose();

  if (disposedCount() !== 4) {
    throw new Error(
      "Solid unkeyed For root disposal did not dispose surviving rows: expected 4 total cleanups, received " +
        disposedCount() + ".",
    );
  }

  if (host.childNodes.length !== 0) {
    throw new Error("Solid unkeyed For ownership validation left DOM nodes behind.");
  }
}

describe("Vynn renderer compared with Solid 2.0", () => {
  it(
    "measures keyed and positional list operations, reactive updates, and disposal",
    async () => {
      assertSolidOwnershipLifecycle();

      assertSolidUnkeyedOwnershipLifecycle();

      const measurements: Measurement[] = [];
      const suites = [
        { identity: "keyed", frameworks },
        { identity: "positional", frameworks: positionalFrameworks },
      ] as const;

      for (const suite of suites) {
        for (const rowCount of MOUNT_ROW_COUNTS) {
          for (const framework of suite.frameworks) {
            measurements.push(
              measureMount(framework, rowCount, suite.identity + " initial mount"),
            );
          }
        }

        for (const framework of suite.frameworks) {
          const host = document.createElement("div");
          const harness = framework.create(UPDATE_ROW_COUNT);
          const dispose = framework.mount(harness, host);
          framework.flush();
          assertRows(host, UPDATE_ROW_COUNT, harness);

          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " single row update",
              () => harness.updateOne(),
            ),
          );
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " all rows update",
              () => harness.updateAll(),
            ),
          );
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " reverse",
              () => harness.reverse(),
            ),
          );
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " append 100 rows",
              () => harness.append(LIST_DELTA),
              UPDATE_ROW_COUNT + LIST_DELTA,
              () => {
                harness.removeLast(LIST_DELTA);
              },
            ),
          );
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " remove first 100",
              () => {
                pendingRemovedRows = harness.removeFirst(LIST_DELTA);
              },
              UPDATE_ROW_COUNT - LIST_DELTA,
              () => {
                harness.prepend(pendingRemovedRows);
                pendingRemovedRows = [];
              },
            ),
          );
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " remove last 100",
              () => {
                pendingRemovedRows = harness.removeLast(LIST_DELTA);
              },
              UPDATE_ROW_COUNT - LIST_DELTA,
              () => {
                harness.appendRows(pendingRemovedRows);
                pendingRemovedRows = [];
              },
            ),
          );

          // Measure the prefix-insertion path independently. Begin each sample
          // with 900 rows, prepend the same 100 detached rows, then restore the
          // 900-row state outside the timed section.
          let prependRows = harness.removeLast(LIST_DELTA);
          framework.flush();
          assertRows(host, UPDATE_ROW_COUNT - LIST_DELTA, harness);
          measurements.push(
            measureOperation(
              framework,
              harness,
              host,
              suite.identity + " prepend 100 rows",
              () => harness.prepend(prependRows),
              UPDATE_ROW_COUNT,
              () => {
                prependRows = harness.removeFirst(LIST_DELTA);
              },
              UPDATE_ROW_COUNT - LIST_DELTA,
            ),
          );


          dispose();
          host.remove();
          measurements.push(
            measureUnmount(framework, UPDATE_ROW_COUNT, suite.identity + " unmount"),
          );
        }
      }

      const cpuProfiles = [];
      for (const suite of suites) {
        for (const framework of suite.frameworks) {
          cpuProfiles.push(await profileUnmountCPU(framework, UPDATE_ROW_COUNT));
        }
      }
      console.log("\nUnmount CPU profiles (5 isolated 1k-row cycles)");
      console.log(JSON.stringify(cpuProfiles, null, 2));

      const outputDirectory = resolve(process.cwd(), ".cache");
      const outputPath = resolve(outputDirectory, "renderer-results.json");
      mkdirSync(outputDirectory, { recursive: true });
      writeFileSync(
        outputPath,
        JSON.stringify(
          {
            node: process.version,
            solid: {
              solidJs: "2.0.5",
              solidWeb: "2.0.5",
            },
            environment: "Vitest + jsdom",
            warmupSamples: WARMUP_SAMPLES,
            measuredSamples: MEASURED_SAMPLES,
            measurements,
          },
          null,
          2,
        ),
      );

      console.log("\nRenderer comparison (median milliseconds; lower is better)");
      console.table(
        measurements.map(({ framework, scenario, rows, medianMs, p95Ms }) => ({
          framework,
          scenario,
          rows,
          medianMs,
          p95Ms,
        })),
      );

      console.log("\nResults written to " + outputPath);
    },
    180_000,
  );
});

let pendingRemovedRows: Row[] = [];
