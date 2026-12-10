import { test } from "vitest";

import * as vynnRuntime from "../.cache/vynn-core-bench/core-runtime.js";
import * as solidRuntime from "../.cache/solidjs-bench/solid-runtime.js";

const TEXT_NODE_TYPE = 3;


// Vitest wraps bundled runtime exports with getters. Snapshot them once so the
// timed callbacks call local functions instead of repeatedly crossing the
// module-runner proxy.
type DOMCommitRuntime = typeof import("../../../packages/core/src/render/commit");
type CoreFlowRuntime = typeof import("../../../packages/core/src/render/flow");
type DOMCommitOwner = Parameters<DOMCommitRuntime["beginDOMCommit"]>[0];
type OwnerRuntime = typeof import("../../../packages/core/src/life-cycle/owner");

const {
  $computed: vynnComputed,
  $for: vynnForExport,
  $insert: vynnInsert,
  $state: vynnState,
  $renderEffect: vynnRenderEffect,
  beginDOMCommit: vynnBeginDOMCommit,
  endDOMCommit: vynnEndDOMCommit,
  getOwner: vynnGetOwner,
  batch: vynnBatch,
  createOwner: vynnCreateOwner,
  registerOwnerMount: vynnRegisterOwnerMount,
  createRoot: vynnCreateRoot,
  disposeOwner: vynnDisposeOwner,
  renderToDOM: vynnRenderToDOM,
  runWithOwner: vynnRunWithOwner
} = vynnRuntime as typeof vynnRuntime & DOMCommitRuntime & OwnerRuntime;

const vynnFor = vynnForExport as unknown as CoreFlowRuntime["$for"];

// Catch accidental duplicate source modules before running diagnostics. The
// commit module must flush mounts registered on owners created by the runtime
// instance used by the rest of this benchmark bundle.
function assertVynnDiagnosticModuleIdentity(): void {
  const owner = vynnCreateOwner(null);
  let mounted = 0;

  vynnRunWithOwner(owner, () => {
    if (vynnGetOwner() !== owner) {
      throw new Error("The benchmark owner diagnostic is not using the active runtime instance.");
    }

    vynnRegisterOwnerMount(owner, () => {
      mounted++;
    });
  });

  vynnBeginDOMCommit(owner);
  vynnEndDOMCommit(true);
  vynnDisposeOwner(owner);

  if (mounted !== 1) {
    throw new Error("The benchmark commit diagnostic did not flush the runtime owner's mount.");
  }
}

assertVynnDiagnosticModuleIdentity();

const {
  createComponent: solidCreateComponent,
  createEffect: solidCreateEffect,
  createMemo: solidCreateMemo,
  createRoot: solidCreateRoot,
  createSignal: solidCreateSignal,
  flush: solidFlush,
  For: solidFor,
  render: solidRender
} = solidRuntime;

type Item = {
  id: number;
  label: string;
};

type ListHarness = {
  target: HTMLElement;
  setItems(items: Item[]): void;
  dispose(): void;
};

let benchmarkSink: unknown;

function createItems(version = "A"): Item[] {
  return Array.from({ length: 1_000 }, (_, id) => ({
    id,
    label: `${version}-row-${id}`
  }));
}

function mountVynnList(initial: Item[], includeIndex = false): ListHarness {
  const target = document.createElement("main");
  const items = vynnState(initial);

  const dispose = vynnRenderToDOM(
    () =>
      vynnFor(
        () => items.value as unknown as Item[],
        (item: Item, index) => {
          const row = document.createElement("li");
          row.dataset.id = String(item.id);
          vynnInsert(row, () =>
            includeIndex
              ? `${item.label}:${index.value}`
              : item.label
          );
          return row;
        },
        item => item.id,
        false,
        true,
        includeIndex
      ),
    target
  );

  return {
    target,
    setItems(next) {
      items.value = next;
    },
    dispose() {
      dispose();
      target.remove();
    }
  };
}

function mountVynnManualRows(initial: Item[]): ListHarness {
  const target = document.createElement("main");
  const states: Array<{ value: Item }> = [];

  const dispose = vynnRenderToDOM(() => {
    const list = document.createElement("ul");

    for (const item of initial) {
      const state = vynnState(item);
      const row = document.createElement("li");
      row.dataset.id = String(item.id);
      vynnInsert(row, () => state.value.label);
      list.appendChild(row);
      states.push(state);
    }

    return list;
  }, target);

  return {
    target,
    setItems(next) {
      if (next.length !== states.length) {
        throw new Error("A manual stable-row update must preserve row count.");
      }

      vynnBatch(() => {
        for (let index = 0; index < states.length; index++) {
          states[index]!.value = next[index]!;
        }
      });
    },
    dispose() {
      dispose();
      target.remove();
    }
  };
}

function mountSolidList(initial: Item[], includeIndex = false): ListHarness {
  const target = document.createElement("main");
  const [items, setItems] = solidCreateSignal(initial);

  const dispose = solidRender(
    () =>
      solidCreateComponent(solidFor, {
        get each() {
          return items();
        },
        keyed: (item: Item) => item.id,
        children: (item: () => Item, index: () => number) => {
          const row = document.createElement("li");
          row.dataset.id = String(item().id);

          const text = document.createTextNode("");
          row.appendChild(text);

          solidCreateEffect(
            () =>
              includeIndex
                ? `${item().label}:${index()}`
                : item().label,
            value => {
              text.data = value;
            }
          );

          return row;
        }
      }),
    target
  );

  return {
    target,
    setItems(next) {
      solidFlush(() => setItems(next));
    },
    dispose() {
      dispose();
      target.remove();
    }
  };
}

async function runPair(
  bench: (name: string, operation: () => void) => { run(): Promise<unknown> },
  label: string,
  vynnOperation: () => void,
  solidOperation: () => void,
  solidLabel = label
): Promise<void> {
  await bench(`Vynn: ${label}`, vynnOperation).run();
  await bench(`Solid 2.0: ${solidLabel}`, solidOperation).run();
}

test("Vynn vs Solid 2.0 reactive graph propagation", async ({ bench }) => {
  const vynnFanOutOwner = vynnCreateOwner(null);
  const vynnFanOut = vynnRunWithOwner(vynnFanOutOwner, () => {
    const source = vynnState(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      vynnComputed(() => source.value + index)
    );
    return { source, derived };
  });

  const solidFanOut = solidCreateRoot(dispose => {
    const [source, setSource] = solidCreateSignal(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      solidCreateMemo(() => source() + index)
    );
    return { dispose, setSource, derived };
  });

  try {
    const vynnUpdate = () => {
      vynnFanOut.source.value++;
      benchmarkSink = vynnFanOut.derived.reduce(
        (sum, value) => sum + value.value,
        0
      );
    };
    const solidUpdate = () => {
      solidFlush(() => solidFanOut.setSource(value => value + 1));
      benchmarkSink = solidFanOut.derived.reduce(
        (sum, value) => sum + value(),
        0
      );
    };

    vynnUpdate();
    solidUpdate();

    await runPair(
      bench,
      "one source updating and reading 1,000 computed values",
      vynnUpdate,
      solidUpdate
    );
  } finally {
    vynnDisposeOwner(vynnFanOutOwner);
    solidFanOut.dispose();
  }

  const vynnFanInOwner = vynnCreateOwner(null);
  const vynnFanIn = vynnRunWithOwner(vynnFanInOwner, () => {
    const sources = Array.from({ length: 1_000 }, (_, index) =>
      vynnState(index)
    );
    const total = vynnComputed(() =>
      sources.reduce((sum, source) => sum + source.value, 0)
    );
    return { sources, total };
  });

  const solidFanIn = solidCreateRoot(dispose => {
    const sources = Array.from({ length: 1_000 }, (_, index) =>
      solidCreateSignal(index)
    );
    const total = solidCreateMemo(() =>
      sources.reduce((sum, source) => sum + source[0](), 0)
    );
    return { dispose, sources, total };
  });

  try {
    const vynnUpdate = () => {
      vynnFanIn.sources[500]!.value++;
      benchmarkSink = vynnFanIn.total.value;
    };
    const solidUpdate = () => {
      solidFlush(() => {
        const setSource = solidFanIn.sources[500]![1];
        setSource(value => value + 1);
      });
      benchmarkSink = solidFanIn.total();
    };

    vynnUpdate();
    solidUpdate();

    await runPair(
      bench,
      "one computed reading 1,000 source signals",
      vynnUpdate,
      solidUpdate
    );
  } finally {
    vynnDisposeOwner(vynnFanInOwner);
    solidFanIn.dispose();
  }
});

void benchmarkSink;

test("Vynn vs Solid 2.0 independent row-effect updates", async ({ bench }) => {
  const vynnRows = vynnCreateRoot(dispose => {
    const rows = Array.from({ length: 1_000 }, (_, index) => {
      const state = vynnState(`A-row-${index}`);
      const text = document.createTextNode("");

      vynnRenderEffect(() => {
        text.data = state.value;
      });

      return { state, text };
    });

    return { dispose, rows };
  });

  const solidRows = solidCreateRoot(dispose => {
    const rows = Array.from({ length: 1_000 }, (_, index) => {
      const [read, write] = solidCreateSignal(`A-row-${index}`);
      const text = document.createTextNode("");

      solidCreateEffect(
        () => read(),
        value => {
          text.data = value;
        }
      );

      return { read, write, text };
    });

    return { dispose, rows };
  });

  let vynnUseNext = true;
  let solidUseNext = true;

  const updateVynn = () => {
    const next = vynnUseNext ? "B" : "A";
    vynnUseNext = !vynnUseNext;

    vynnBatch(() => {
      for (const row of vynnRows.rows) {
        row.state.value = `${next}-row`;
      }
    });

    benchmarkSink = vynnRows.rows[0]?.text.data;
  };

  const updateSolid = () => {
    const next = solidUseNext ? "B" : "A";
    solidUseNext = !solidUseNext;

    solidFlush(() => {
      for (const row of solidRows.rows) {
        row.write(`${next}-row`);
      }
    });

    benchmarkSink = solidRows.rows[0]?.text.data;
  };

  try {
    updateVynn();
    updateSolid();

    await runPair(
      bench,
      "update 1,000 independent reactive row effects",
      updateVynn,
      updateSolid
    );
  } finally {
    vynnRows.dispose();
    solidRows.dispose();
  }
});


test("Vynn vs Solid 2.0 attached DOM text updates", async ({ bench }) => {
  const vynnRows = vynnCreateRoot(dispose => {
    const target = document.createElement("main");
    const rows = Array.from({ length: 1_000 }, (_, index) => {
      const state = vynnState(`A-row-${index}`);
      const element = document.createElement("li");
      target.appendChild(element);
      vynnInsert(element, () => state.value);
      return state;
    });

    document.body.appendChild(target);
    return { dispose, target, rows };
  });

  const vynnDirectRows = vynnCreateRoot(dispose => {
    const target = document.createElement("main");
    const rows = Array.from({ length: 1_000 }, (_, index) => {
      const state = vynnState(`A-row-${index}`);
      const element = document.createElement("li");
      const text = document.createTextNode(state.value);
      element.appendChild(text);
      target.appendChild(element);

      vynnRenderEffect(() => {
        text.data = state.value;
      });

      return state;
    });

    document.body.appendChild(target);
    return { dispose, target, rows };
  });

  type PatchStage =
    | "accessor"
    | "current"
    | "primitive"
    | "nodeType"
    | "nodeTypeConstant"
    | "cachedTextNoCommit"
    | "cachedTextLastChildNoCommit"
    | "cachedTextParentNoCommit"
    | "cachedTextSiblingNoCommit"
    | "cachedTextPositionNoCommit"
    | "cachedTextCommit"
    | "cachedTextCommitCatch"
    | "cachedText"
    | "cachedTextBatchCommit"
    | "nodeTypeLiteral"
    | "stringNode"
    | "guards"
    | "parent"
    | "sibling"
    | "position"
    | "settled";

  const createVynnPatchRows = (stage: PatchStage) =>
    vynnCreateRoot(dispose => {
      const target = document.createElement("main");
      const activeOwner = vynnGetOwner();
      if (!activeOwner) {
        throw new Error("The benchmark fixture could not read its active Vynn owner.");
      }
      const owner = activeOwner as DOMCommitOwner;
      const rows = Array.from({ length: 1_000 }, (_, index) => {
        const state = vynnState(`A-row-${index}`);
        const element = document.createElement("li");
        const renderChild = () => state.value;
        let current: Node[] = [];
        let rendered = false;
        let text!: Text;
        let cachedText: Text | undefined;

        target.appendChild(element);

        const renderInitial = () => {
          vynnBeginDOMCommit(owner);
          let committed = false;

          try {
            const childValue = renderChild();
            text = document.createTextNode(String(childValue));
            element.insertBefore(text, null);
            current = [text];
            cachedText = text;
            rendered = true;
            committed = true;
          } finally {
            vynnEndDOMCommit(committed);
          }
        };

        const updateText = (() => {
          switch (stage) {
            case "accessor":
              return () => {
                if (rendered) {
                  const next = String(renderChild());
                  if (text.data !== next) text.data = next;
                  return;
                }
                renderInitial();
              };

            case "current":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;
                  const node = previous as Text;
                  const next = String(childValue);
                  if (node.data !== next) node.data = next;
                  return;
                }
                renderInitial();
              };

            case "primitive":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    typeof childValue === "string" ||
                    typeof childValue === "number" ||
                    typeof childValue === "bigint"
                  ) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "nodeType":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (previous?.nodeType === Node.TEXT_NODE) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "nodeTypeConstant":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (previous?.nodeType === TEXT_NODE_TYPE) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "cachedTextNoCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextLastChildNoCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                    if (element.lastChild !== node) element.insertBefore(node, null);
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextParentNoCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                    if (node.parentNode !== element) element.insertBefore(node, null);
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextSiblingNoCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                    if (node.nextSibling !== null) element.insertBefore(node, null);
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextPositionNoCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                    if (node.parentNode !== element || node.nextSibling !== null) {
                      element.insertBefore(node, null);
                    }
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextCommit":
              return () => {
                if (rendered) {
                  vynnBeginDOMCommit(owner);
                  let committed = false;

                  try {
                    const childValue = renderChild();
                    const node = cachedText;

                    if (
                      (typeof childValue === "string" ||
                        typeof childValue === "number" ||
                        typeof childValue === "bigint") &&
                      node
                    ) {
                      const next = String(childValue);
                      if (node.data !== next) node.data = next;
                    }

                    committed = true;
                  } finally {
                    vynnEndDOMCommit(committed);
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextCommitCatch":
              return () => {
                if (rendered) {
                  vynnBeginDOMCommit(owner);

                  try {
                    const childValue = renderChild();
                    const node = cachedText;

                    if (
                      (typeof childValue === "string" ||
                        typeof childValue === "number" ||
                        typeof childValue === "bigint") &&
                      node
                    ) {
                      const next = String(childValue);
                      if (node.data !== next) node.data = next;
                    }
                  } catch (error) {
                    vynnEndDOMCommit(false);
                    throw error;
                  }

                  vynnEndDOMCommit(true);
                  return;
                }
                renderInitial();
              };

            case "cachedText":
              return () => {
                if (rendered) {
                  // Match the production settled path, but source the stable
                  // Text node from a cached reference instead of current[0].
                  vynnBeginDOMCommit(owner);
                  let committed = false;

                  try {
                    const childValue = renderChild();
                    const node = cachedText;

                    if (
                      (typeof childValue === "string" ||
                        typeof childValue === "number" ||
                        typeof childValue === "bigint") &&
                      node
                    ) {
                      const next = String(childValue);
                      if (node.data !== next) node.data = next;

                      if (element.lastChild !== node) {
                        element.insertBefore(node, null);
                      }
                    }

                    committed = true;
                  } finally {
                    vynnEndDOMCommit(committed);
                  }

                  return;
                }
                renderInitial();
              };

            case "cachedTextBatchCommit":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const node = cachedText;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    node
                  ) {
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;

                    if (element.lastChild !== node) {
                      element.insertBefore(node, null);
                    }
                  }

                  return;
                }
                renderInitial();
              };


            case "nodeTypeLiteral":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (previous?.nodeType === 3) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "stringNode":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    typeof childValue === "string" &&
                    previous?.nodeType === Node.TEXT_NODE
                  ) {
                    const node = previous as Text;
                    const next = childValue;
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "guards":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    previous?.nodeType === Node.TEXT_NODE
                  ) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;
                  }
                  return;
                }
                renderInitial();
              };

            case "parent":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    previous?.nodeType === Node.TEXT_NODE
                  ) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;

                    if (node.parentNode !== element) {
                      element.insertBefore(node, null);
                    }
                  }
                  return;
                }
                renderInitial();
              };

            case "sibling":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    previous?.nodeType === Node.TEXT_NODE
                  ) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;

                    if (node.nextSibling !== null) {
                      element.insertBefore(node, null);
                    }
                  }
                  return;
                }
                renderInitial();
              };

            case "position":
              return () => {
                if (rendered) {
                  const childValue = renderChild();
                  const previous = current.length === 1 ? current[0] : undefined;

                  if (
                    (typeof childValue === "string" ||
                      typeof childValue === "number" ||
                      typeof childValue === "bigint") &&
                    previous?.nodeType === Node.TEXT_NODE
                  ) {
                    const node = previous as Text;
                    const next = String(childValue);
                    if (node.data !== next) node.data = next;

                    if (node.parentNode !== element || node.nextSibling !== null) {
                      element.insertBefore(node, null);
                    }
                  }
                  return;
                }
                renderInitial();
              };

            case "settled":
              return () => {
                if (rendered) {
                  vynnBeginDOMCommit(owner);
                  let committed = false;

                  try {
                    const childValue = renderChild();
                    const previous = current.length === 1 ? current[0] : undefined;

                    if (
                      (typeof childValue === "string" ||
                        typeof childValue === "number" ||
                        typeof childValue === "bigint") &&
                      previous?.nodeType === Node.TEXT_NODE
                    ) {
                      const node = previous as Text;
                      const next = String(childValue);

                      if (node.data !== next) node.data = next;

                      if (node.parentNode !== element || node.nextSibling !== null) {
                        element.insertBefore(node, null);
                      }
                    }

                    committed = true;
                  } finally {
                    vynnEndDOMCommit(committed);
                  }

                  return;
                }

                renderInitial();
              };
          }
        })();

        vynnRenderEffect(updateText);
        return state;
      });

      document.body.appendChild(target);
      return { dispose, target, rows, commitOwner: owner };
    });

  const vynnPatchRows = createVynnPatchRows("accessor");
  const vynnCurrentRows = createVynnPatchRows("current");
  const vynnPrimitiveRows = createVynnPatchRows("primitive");
  const vynnNodeTypeRows = createVynnPatchRows("nodeType");
  const vynnNodeTypeConstantRows = createVynnPatchRows("nodeTypeConstant");
  const vynnCachedTextNoCommitRows = createVynnPatchRows("cachedTextNoCommit");
  const vynnCachedTextLastChildNoCommitRows = createVynnPatchRows("cachedTextLastChildNoCommit");
  const vynnCachedTextParentNoCommitRows = createVynnPatchRows("cachedTextParentNoCommit");
  const vynnCachedTextSiblingNoCommitRows = createVynnPatchRows("cachedTextSiblingNoCommit");
  const vynnCachedTextPositionNoCommitRows = createVynnPatchRows("cachedTextPositionNoCommit");
  const vynnCachedTextCommitRows = createVynnPatchRows("cachedTextCommit");
  const vynnCachedTextCommitCatchRows = createVynnPatchRows("cachedTextCommitCatch");
  const vynnCachedTextRows = createVynnPatchRows("cachedText");
  const vynnCachedTextBatchCommitRows = createVynnPatchRows("cachedTextBatchCommit");
  const vynnNodeTypeLiteralRows = createVynnPatchRows("nodeTypeLiteral");
  const vynnStringNodeRows = createVynnPatchRows("stringNode");
  const vynnGuardRows = createVynnPatchRows("guards");
  const vynnParentRows = createVynnPatchRows("parent");
  const vynnSiblingRows = createVynnPatchRows("sibling");
  const vynnPositionRows = createVynnPatchRows("position");
  const vynnSettledRows = createVynnPatchRows("settled");

  const solidRows = solidCreateRoot(dispose => {
    const target = document.createElement("main");
    const rows = Array.from({ length: 1_000 }, (_, index) => {
      const [read, write] = solidCreateSignal(`A-row-${index}`);
      const element = document.createElement("li");
      const text = document.createTextNode(read());
      element.appendChild(text);
      target.appendChild(element);
      solidCreateEffect(
        () => read(),
        value => {
          text.data = value;
        }
      );
      return write;
    });

    document.body.appendChild(target);
    return { dispose, target, rows };
  });

  let vynnDirectChanged = false;
  const vynnPatchChanged = {
    accessor: false,
    current: false,
    primitive: false,
    nodeType: false,
    nodeTypeConstant: false,
    cachedTextNoCommit: false,
    cachedTextLastChildNoCommit: false,
    cachedTextParentNoCommit: false,
    cachedTextSiblingNoCommit: false,
    cachedTextPositionNoCommit: false,
    cachedTextCommit: false,
    cachedTextCommitCatch: false,
    cachedText: false,
    cachedTextBatchCommit: false,
    nodeTypeLiteral: false,
    stringNode: false,
    guards: false,
    parent: false,
    sibling: false,
    position: false,
    settled: false
  };
  let vynnChanged = false;
  let solidChanged = false;

  const updateVynnPatch = (
    rows: typeof vynnPatchRows,
    phase: keyof typeof vynnPatchChanged
  ) => {
    const prefix = vynnPatchChanged[phase] ? "A" : "B";
    vynnPatchChanged[phase] = !vynnPatchChanged[phase];

    vynnBatch(() => {
      for (const state of rows.rows) state.value = `${prefix}-row`;
    });

    benchmarkSink = rows.target.firstElementChild?.textContent;
  };

  const updateVynnPatchBatchCommit = (
    rows: typeof vynnCachedTextBatchCommitRows
  ) => {
    const prefix = vynnPatchChanged.cachedTextBatchCommit ? "A" : "B";
    vynnPatchChanged.cachedTextBatchCommit = !vynnPatchChanged.cachedTextBatchCommit;

    vynnBeginDOMCommit(rows.commitOwner);
    let committed = false;

    try {
      vynnBatch(() => {
        for (const state of rows.rows) state.value = `${prefix}-row`;
      });
      committed = true;
    } finally {
      vynnEndDOMCommit(committed);
    }

    benchmarkSink = rows.target.firstElementChild?.textContent;
  };

  const updateVynnDirect = () => {
    const prefix = vynnDirectChanged ? "A" : "B";
    vynnDirectChanged = !vynnDirectChanged;

    vynnBatch(() => {
      for (const state of vynnDirectRows.rows) state.value = `${prefix}-row`;
    });

    benchmarkSink = vynnDirectRows.target.firstElementChild?.textContent;
  };

  const updateVynn = () => {
    const prefix = vynnChanged ? "A" : "B";
    vynnChanged = !vynnChanged;

    vynnBatch(() => {
      for (const state of vynnRows.rows) state.value = `${prefix}-row`;
    });

    benchmarkSink = vynnRows.target.firstElementChild?.textContent;
  };

  const updateSolid = () => {
    const prefix = solidChanged ? "A" : "B";
    solidChanged = !solidChanged;

    solidFlush(() => {
      for (const setValue of solidRows.rows) setValue(`${prefix}-row`);
    });

    benchmarkSink = solidRows.target.firstElementChild?.textContent;
  };

  try {
    updateVynn();
    updateSolid();

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with direct Vynn render effects",
      updateVynnDirect,
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with accessor/string patch",
      () => updateVynnPatch(vynnPatchRows, "accessor"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with current-node array lookup",
      () => updateVynnPatch(vynnCurrentRows, "current"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with primitive-type checks",
      () => updateVynnPatch(vynnPrimitiveRows, "primitive"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with Text-node checks",
      () => updateVynnPatch(vynnNodeTypeRows, "nodeType"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with a module-level Text-node constant",
      () => updateVynnPatch(vynnNodeTypeConstantRows, "nodeTypeConstant"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node, no commit or position checks",
      () => updateVynnPatch(vynnCachedTextNoCommitRows, "cachedTextNoCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node and lastChild check",
      () => updateVynnPatch(vynnCachedTextLastChildNoCommitRows, "cachedTextLastChildNoCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node and parent check only",
      () => updateVynnPatch(vynnCachedTextParentNoCommitRows, "cachedTextParentNoCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node and sibling check only",
      () => updateVynnPatch(vynnCachedTextSiblingNoCommitRows, "cachedTextSiblingNoCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node and both position checks",
      () => updateVynnPatch(vynnCachedTextPositionNoCommitRows, "cachedTextPositionNoCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with cached Text node and commit boundary",
      () => updateVynnPatch(vynnCachedTextCommitRows, "cachedTextCommit"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with commit catch path",
      () => updateVynnPatch(vynnCachedTextCommitCatchRows, "cachedTextCommitCatch"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with a cached Text-node reference",
      () => updateVynnPatch(vynnCachedTextRows, "cachedText"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with one shared batch commit",
      () => updateVynnPatchBatchCommit(vynnCachedTextBatchCommitRows),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with numeric Text-node checks",
      () => updateVynnPatch(vynnNodeTypeLiteralRows, "nodeTypeLiteral"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with string + Text-node checks",
      () => updateVynnPatch(vynnStringNodeRows, "stringNode"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with primitive and Text-node guards",
      () => updateVynnPatch(vynnGuardRows, "guards"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with parent validation",
      () => updateVynnPatch(vynnParentRows, "parent"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with sibling-position validation",
      () => updateVynnPatch(vynnSiblingRows, "sibling"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with parent + sibling validation",
      () => updateVynnPatch(vynnPositionRows, "position"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots with the settled $insert callback shape",
      () => updateVynnPatch(vynnSettledRows, "settled"),
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );

    await runPair(
      bench,
      "update 1,000 attached DOM text slots through Vynn $insert",
      updateVynn,
      updateSolid,
      "update 1,000 attached DOM text slots with direct effects"
    );
  } finally {
    vynnDirectRows.dispose();
    vynnPatchRows.dispose();
    vynnCurrentRows.dispose();
    vynnPrimitiveRows.dispose();
    vynnNodeTypeRows.dispose();
    vynnNodeTypeConstantRows.dispose();
    vynnCachedTextNoCommitRows.dispose();
    vynnCachedTextLastChildNoCommitRows.dispose();
    vynnCachedTextParentNoCommitRows.dispose();
    vynnCachedTextSiblingNoCommitRows.dispose();
    vynnCachedTextPositionNoCommitRows.dispose();
    vynnCachedTextCommitRows.dispose();
    vynnCachedTextCommitCatchRows.dispose();
    vynnCachedTextRows.dispose();
    vynnCachedTextBatchCommitRows.dispose();
    vynnNodeTypeLiteralRows.dispose();
    vynnStringNodeRows.dispose();
    vynnGuardRows.dispose();
    vynnParentRows.dispose();
    vynnSiblingRows.dispose();
    vynnPositionRows.dispose();
    vynnSettledRows.dispose();
    vynnRows.dispose();
    solidRows.dispose();
    vynnDirectRows.target.remove();
    vynnPatchRows.target.remove();
    vynnCurrentRows.target.remove();
    vynnPrimitiveRows.target.remove();
    vynnNodeTypeRows.target.remove();
    vynnNodeTypeConstantRows.target.remove();
    vynnCachedTextNoCommitRows.target.remove();
    vynnCachedTextLastChildNoCommitRows.target.remove();
    vynnCachedTextParentNoCommitRows.target.remove();
    vynnCachedTextSiblingNoCommitRows.target.remove();
    vynnCachedTextPositionNoCommitRows.target.remove();
    vynnCachedTextCommitRows.target.remove();
    vynnCachedTextCommitCatchRows.target.remove();
    vynnCachedTextRows.target.remove();
    vynnCachedTextBatchCommitRows.target.remove();
    vynnNodeTypeLiteralRows.target.remove();
    vynnStringNodeRows.target.remove();
    vynnGuardRows.target.remove();
    vynnParentRows.target.remove();
    vynnSiblingRows.target.remove();
    vynnPositionRows.target.remove();
    vynnSettledRows.target.remove();
    vynnRows.target.remove();
    solidRows.target.remove();
  }
});

test("Vynn vs Solid 2.0 same-reference keyed list updates", async ({ bench }) => {
  const items = createItems("A");
  const firstCopy = [...items];
  const secondCopy = [...items];
  const vynn = mountVynnList(items);
  const solidList = mountSolidList(items);
  let vynnUseFirst = true;
  let solidUseFirst = true;

  const updateVynn = () => {
    vynn.setItems(vynnUseFirst ? firstCopy : secondCopy);
    vynnUseFirst = !vynnUseFirst;
    benchmarkSink = vynn.target.firstElementChild?.textContent;
  };

  const updateSolid = () => {
    solidList.setItems(solidUseFirst ? firstCopy : secondCopy);
    solidUseFirst = !solidUseFirst;
    benchmarkSink = solidList.target.firstElementChild?.textContent;
  };

  try {
    updateVynn();
    updateSolid();

    await runPair(
      bench,
      "replace a 1,000-row array while preserving every item identity",
      updateVynn,
      updateSolid
    );
  } finally {
    vynn.dispose();
    solidList.dispose();
  }
});

test("Vynn vs Solid 2.0 owner lifecycle", async ({ bench }) => {
  const vynnCreateAndDispose = () => {
    let total = 0;

    for (let batch = 0; batch < 64; batch++) {
      const instance = vynnCreateRoot(dispose => {
        const values = Array.from({ length: 16 }, (_, index) => {
          const state = vynnState(batch * 16 + index);
          return vynnComputed(() => state.value * 2);
        });
        const value = values.reduce((sum, memo) => sum + memo.value, 0);
        return { dispose, value };
      });

      total += instance.value;
      instance.dispose();
    }

    benchmarkSink = total;
  };

  const solidCreateAndDispose = () => {
    let total = 0;

    for (let batch = 0; batch < 64; batch++) {
      const instance = solidCreateRoot(dispose => {
        const values = Array.from({ length: 16 }, (_, index) => {
          const [state] = solidCreateSignal(batch * 16 + index);
          return solidCreateMemo(() => state() * 2);
        });
        const value = values.reduce((sum, memo) => sum + memo(), 0);
        return { dispose, value };
      });

      total += instance.value;
      instance.dispose();
    }

    benchmarkSink = total;
  };

  await runPair(
    bench,
    "create/dispose 64 owners × 16 state/computed pairs",
    vynnCreateAndDispose,
    solidCreateAndDispose
  );

  const runVynnSiblingDisposal = (reverse: boolean) => {
    const count = vynnCreateRoot(parentDispose => {
      const children = Array.from({ length: 1_000 }, () =>
        vynnCreateRoot(dispose => dispose)
      );
      const ordered = reverse ? children.reverse() : children;

      for (const dispose of ordered) dispose();
      parentDispose();
      return ordered.length;
    });
    benchmarkSink = count;
  };

  const runSolidSiblingDisposal = (reverse: boolean) => {
    const count = solidCreateRoot(parentDispose => {
      const children = Array.from({ length: 1_000 }, () =>
        solidCreateRoot(dispose => dispose)
      );
      const ordered = reverse ? children.reverse() : children;

      for (const dispose of ordered) dispose();
      parentDispose();
      return ordered.length;
    });
    benchmarkSink = count;
  };

  await runPair(
    bench,
    "create/dispose 1,000 sibling owners in insertion order",
    () => runVynnSiblingDisposal(false),
    () => runSolidSiblingDisposal(false)
  );

  await runPair(
    bench,
    "create/dispose 1,000 sibling owners in reverse order",
    () => runVynnSiblingDisposal(true),
    () => runSolidSiblingDisposal(true)
  );
});

test("Vynn vs Solid 2.0 keyed list mount and disposal", async ({ bench }) => {
  const vynnMount = () => {
    const harness = mountVynnList(createItems());
    benchmarkSink = harness.target.querySelectorAll("li").length;
    harness.dispose();
  };
  const solidMount = () => {
    const harness = mountSolidList(createItems());
    benchmarkSink = harness.target.querySelectorAll("li").length;
    harness.dispose();
  };

  vynnMount();
  solidMount();

  await runPair(
    bench,
    "mount/dispose 1,000 stable keyed rows",
    vynnMount,
    solidMount
  );
});

test("Vynn vs Solid 2.0 stable keyed reorder", async ({ bench }) => {
  const ascending = createItems("A");
  const descending = [...ascending].reverse();

  const vynn = mountVynnList(ascending);
  const solidList = mountSolidList(ascending);
  let vynnReverse = false;
  let solidReverse = false;

  const updateVynn = () => {
    vynn.setItems(vynnReverse ? ascending : descending);
    vynnReverse = !vynnReverse;
    benchmarkSink = vynn.target.firstElementChild?.getAttribute("data-id");
  };

  const updateSolid = () => {
    solidList.setItems(solidReverse ? ascending : descending);
    solidReverse = !solidReverse;
    benchmarkSink = solidList.target.firstElementChild?.getAttribute("data-id");
  };

  try {
    updateVynn();
    updateSolid();

    await bench("Vynn: reverse 1,000 stable keyed rows", updateVynn).run();
    await bench("Solid 2.0: reverse 1,000 stable keyed rows", updateSolid).run();

    vynn.setItems(ascending);
    solidList.setItems(ascending);

    if (
      vynn.target.querySelector("li")?.dataset.id !== "0" ||
      solidList.target.querySelector("li")?.dataset.id !== "0"
    ) {
      throw new Error("A keyed reorder benchmark did not restore the original row order.");
    }
  } finally {
    vynn.dispose();
    solidList.dispose();
  }
});

test("Vynn vs Solid 2.0 stable keyed row-data updates", async ({ bench }) => {
  const ascending = createItems("A");
  const updated = createItems("B");
  const manual = mountVynnManualRows(ascending);
  const vynn = mountVynnList(ascending);
  const solidList = mountSolidList(ascending);
  let manualChanged = false;
  let vynnChanged = false;
  let solidChanged = false;

  const updateManual = () => {
    manual.setItems(manualChanged ? ascending : updated);
    manualChanged = !manualChanged;
    benchmarkSink = manual.target.firstElementChild?.textContent ?? "";
  };

  const updateVynn = () => {
    vynn.setItems(vynnChanged ? ascending : updated);
    vynnChanged = !vynnChanged;
    benchmarkSink = vynn.target.firstElementChild?.textContent ?? "";
  };

  const updateSolid = () => {
    solidList.setItems(solidChanged ? ascending : updated);
    solidChanged = !solidChanged;
    benchmarkSink = solidList.target.firstElementChild?.textContent ?? "";
  };

  try {
    updateManual();
    updateVynn();
    updateSolid();

    await bench(
      "Vynn: update 1,000 preallocated row states through $insert",
      updateManual
    ).run();
    await bench(
      "Vynn: update data in 1,000 stable keyed rows without reordering",
      updateVynn
    ).run();
    await bench(
      "Solid 2.0: update data in 1,000 stable keyed rows without reordering",
      updateSolid
    ).run();

    vynn.setItems(updated);
    solidList.setItems(updated);

    if (
      !vynn.target.textContent?.includes("B-row-0") ||
      !solidList.target.textContent?.includes("B-row-0")
    ) {
      throw new Error("A stable keyed row-data benchmark did not update row text.");
    }
  } finally {
    manual.dispose();
    vynn.dispose();
    solidList.dispose();
  }
});

test("Vynn vs Solid 2.0 stable keyed reorder and row-data updates", async ({ bench }) => {
  const ascending = createItems("A");
  const descending = [...createItems("B")].reverse();
  const vynn = mountVynnList(ascending, true);
  const solidList = mountSolidList(ascending, true);
  let vynnReverse = false;
  let solidReverse = false;

  const updateVynn = () => {
    vynn.setItems(vynnReverse ? ascending : descending);
    vynnReverse = !vynnReverse;
    benchmarkSink = vynn.target.firstElementChild?.textContent ?? "";
  };

  const updateSolid = () => {
    solidList.setItems(solidReverse ? ascending : descending);
    solidReverse = !solidReverse;
    benchmarkSink = solidList.target.firstElementChild?.textContent ?? "";
  };

  try {
    updateVynn();
    updateSolid();

    await bench(
      "Vynn: reverse and update 1,000 stable keyed rows",
      updateVynn
    ).run();
    await bench(
      "Solid 2.0: reverse and update 1,000 stable keyed rows",
      updateSolid
    ).run();

    if (
      vynn.target.querySelectorAll("li").length !== 1_000 ||
      solidList.target.querySelectorAll("li").length !== 1_000
    ) {
      throw new Error("A stable keyed update benchmark lost list rows.");
    }
  } finally {
    vynn.dispose();
    solidList.dispose();
  }
});
