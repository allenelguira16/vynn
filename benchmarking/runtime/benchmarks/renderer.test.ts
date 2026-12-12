import { mkdirSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { createComponent, createRenderEffect, createSignal, createStore, For, flush } from "solid-js";
import { insert, render, template } from "@solidjs/web";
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
  readonly length: number;
  readonly firstRow: Row | undefined;
  readonly middleRow: Row | undefined;
  readonly lastRow: Row | undefined;
  readonly debugOrderFirstId?: number;
  readonly debugMappedFirstId?: string;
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
  createInlineRendererHarness(rowCount: number): Harness;
  createDirectComponentHarness(): Harness;
  createNodesComponentHarness(): Harness;
  createOwnedNodesComponentHarness(): Harness;
  createStateCellComponentHarness(): Harness;
  renderToDOM(App: () => Node, host: Element): () => void;
};

const solidTable = template("<table><tbody></tbody></table>");
const solidRow = template("<tr><td></td><td></td></tr>");

function createSolidHarness(rowCount: number): Harness {
  let rows: Row[] = [];
  let getRowOrder: () => number[] = () => [];
  let setRowOrder: (next: number[]) => void = () => {};
  let mutateRows: (recipe: (draft: Row[]) => void) => void;
  let getMappedFirstId: () => string = () => "not-mounted";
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

    const list = createComponent(For, {
      get each() {
        return getRowOrder();
      },
      children: (id) => {
        const row = getRow(id);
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
      },
    }) as () => Node[];

    getMappedFirstId = () => {
      const first = list()[0];
      return first instanceof Element
        ? first.querySelector("td")?.textContent ?? "missing-cell"
        : String(first);
    };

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
    get debugOrderFirstId(): number | undefined {
      return getRowOrder()[0];
    },
    get debugMappedFirstId(): string {
      return getMappedFirstId();
    },
  };
}
function createRows(rowCount: number): Row[] {
  return Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    value: index + 1,
  }));
}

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
    mount: (harness, host) => render(() => harness.App() as Element, host),
    flush,
  },
];

function assertRows(host: Element, expectedCount: number, harness: Harness): void {
  if (expectedCount === UPDATE_ROW_COUNT) {
    const target = host.querySelectorAll("tbody > tr").item(
      Math.floor(expectedCount / 2),
    );
    console.log("[renderer-debug:assert-host]", {
      hostAttribute: host.getAttribute("data-renderer-bench-host"),
      targetRow: target?.outerHTML,
      bindingMarkedInTarget: !!target?.querySelector(
        '[data-debug-row-501-binding="true"]',
      ),
      bindingMarkedInHost: !!host.querySelector(
        '[data-debug-row-501-binding="true"]',
      ),
    });
  }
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
          cells[0]?.textContent + " / " + cells[1]?.textContent + ". " +
          "List order starts at " + harness.debugOrderFirstId +
          "; mapped node order starts at " + harness.debugMappedFirstId + ".",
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

function measureMount(framework: Framework, rowCount: number): Measurement {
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

  return summarize(framework.name, "initial mount", rowCount, samples);
}

function measureOperation(
  framework: Framework,
  harness: Harness,
  host: HTMLDivElement,
  scenario: string,
  action: () => void,
  expectedRows = UPDATE_ROW_COUNT,
  restore?: () => void,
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
    assertRows(host, UPDATE_ROW_COUNT, harness);

    if (iteration >= WARMUP_SAMPLES) samples.push(elapsed);
  }

  return summarize(framework.name, scenario, UPDATE_ROW_COUNT, samples);
}

function measureUnmount(framework: Framework, rowCount: number): Measurement {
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

  return summarize(framework.name, "unmount", rowCount, samples);
}

describe("Vynn renderer compared with Solid 2.0", () => {
  it("updates a component prop returned from a reactive item cell", () => {
    const host = document.createElement("div");
    const harness = vynn.createStateCellComponentHarness();
    const dispose = vynn.renderToDOM(harness.App, host);

    harness.updateOne();
    assertRows(host, 1, harness);

    dispose();
    host.remove();
  });

  it("updates a component rendered inside a caller-owned $nodes range", () => {
    const host = document.createElement("div");
    const harness = vynn.createOwnedNodesComponentHarness();
    const dispose = vynn.renderToDOM(harness.App, host);

    harness.updateOne();
    assertRows(host, 1, harness);

    dispose();
    host.remove();
  });

  it("updates a component rendered inside a standalone $nodes range", () => {
    const host = document.createElement("div");
    const harness = vynn.createNodesComponentHarness();
    const dispose = vynn.renderToDOM(harness.App, host);

    harness.updateOne();
    assertRows(host, 1, harness);

    dispose();
    host.remove();
  });

  it("updates a direct component prop without a keyed-list range", () => {
    const host = document.createElement("div");
    const harness = vynn.createDirectComponentHarness();
    const dispose = vynn.renderToDOM(harness.App, host);

    harness.updateOne();
    assertRows(host, 1, harness);

    dispose();
    host.remove();
  });

  it("isolates keyed inline JSX from keyed component rows", () => {
    const host = document.createElement("div");
    const harness = vynn.createInlineRendererHarness(10);
    const dispose = vynn.renderToDOM(harness.App, host);

    harness.updateOne();
    assertRows(host, 10, harness);

    dispose();
    host.remove();
  });

  it(
    "measures mount, keyed list operations, reactive updates, and disposal",
    () => {
      const measurements: Measurement[] = [];

      for (const rowCount of MOUNT_ROW_COUNTS) {
        for (const framework of frameworks) {
          measurements.push(measureMount(framework, rowCount));
        }
      }

      for (const framework of frameworks) {
        const host = document.createElement("div");
        host.setAttribute("data-renderer-bench-host", framework.name);
        const harness = framework.create(UPDATE_ROW_COUNT);
        const dispose = framework.mount(harness, host);
        framework.flush();
        assertRows(host, UPDATE_ROW_COUNT, harness);

        measurements.push(
          measureOperation(
            framework,
            harness,
            host,
            "single row update",
            () => harness.updateOne(),
          ),
        );
        measurements.push(
          measureOperation(
            framework,
            harness,
            host,
            "all rows update",
            () => harness.updateAll(),
          ),
        );
        measurements.push(
          measureOperation(
            framework,
            harness,
            host,
            "keyed reverse",
            () => harness.reverse(),
          ),
        );
        measurements.push(
          measureOperation(
            framework,
            harness,
            host,
            "append 100 rows",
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
            "remove first 100 rows",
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

        dispose();
        host.remove();
        measurements.push(measureUnmount(framework, UPDATE_ROW_COUNT));
      }

      const outputPath = fileURLToPath(
        new URL("../.cache/renderer-results.json", import.meta.url),
      );
      mkdirSync(fileURLToPath(new URL("../.cache/", import.meta.url)), {
        recursive: true,
      });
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
