import { test } from "vitest";

import * as vynn from "../.cache/vynn-core-bench/core-runtime.js";
import * as solid from "../.cache/solidjs-bench/solid-runtime.js";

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
  const items = vynn.$state(initial);

  const dispose = vynn.renderToDOM(
    () =>
      vynn.$for(
        () => items.value,
        (item, index) => {
          const row = document.createElement("li");
          row.dataset.id = String(item.value.id);
          vynn.$insert(row, () =>
            includeIndex
              ? `${item.value.label}:${index.value}`
              : item.value.label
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

function mountSolidList(initial: Item[], includeIndex = false): ListHarness {
  const target = document.createElement("main");
  const [items, setItems] = solid.createSignal(initial);

  const dispose = solid.render(
    () =>
      solid.createComponent(solid.For, {
        get each() {
          return items();
        },
        keyed: (item: Item) => item.id,
        children: (item: () => Item, index: () => number) => {
          const row = document.createElement("li");
          row.dataset.id = String(item().id);

          const text = document.createTextNode("");
          row.appendChild(text);

          solid.createEffect(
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
      solid.flush(() => setItems(next));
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
  solidOperation: () => void
): Promise<void> {
  await bench(`Vynn: ${label}`, vynnOperation).run();
  await bench(`Solid 2.0: ${label}`, solidOperation).run();
}

test("Vynn vs Solid 2.0 reactive graph propagation", async ({ bench }) => {
  const vynnFanOutOwner = vynn.createOwner(null);
  const vynnFanOut = vynn.runWithOwner(vynnFanOutOwner, () => {
    const source = vynn.$state(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      vynn.$computed(() => source.value + index)
    );
    return { source, derived };
  });

  const solidFanOut = solid.createRoot(dispose => {
    const [source, setSource] = solid.createSignal(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      solid.createMemo(() => source() + index)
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
      solid.flush(() => solidFanOut.setSource(value => value + 1));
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
    vynn.disposeOwner(vynnFanOutOwner);
    solidFanOut.dispose();
  }

  const vynnFanInOwner = vynn.createOwner(null);
  const vynnFanIn = vynn.runWithOwner(vynnFanInOwner, () => {
    const sources = Array.from({ length: 1_000 }, (_, index) =>
      vynn.$state(index)
    );
    const total = vynn.$computed(() =>
      sources.reduce((sum, source) => sum + source.value, 0)
    );
    return { sources, total };
  });

  const solidFanIn = solid.createRoot(dispose => {
    const sources = Array.from({ length: 1_000 }, (_, index) =>
      solid.createSignal(index)
    );
    const total = solid.createMemo(() =>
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
      solid.flush(() => {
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
    vynn.disposeOwner(vynnFanInOwner);
    solidFanIn.dispose();
  }
});

void benchmarkSink;

test("Vynn vs Solid 2.0 owner lifecycle", async ({ bench }) => {
  const vynnCreateAndDispose = () => {
    let total = 0;

    for (let batch = 0; batch < 64; batch++) {
      const instance = vynn.createRoot(dispose => {
        const values = Array.from({ length: 16 }, (_, index) => {
          const state = vynn.$state(batch * 16 + index);
          return vynn.$computed(() => state.value * 2);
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
      const instance = solid.createRoot(dispose => {
        const values = Array.from({ length: 16 }, (_, index) => {
          const [state] = solid.createSignal(batch * 16 + index);
          return solid.createMemo(() => state() * 2);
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
    const count = vynn.createRoot(parentDispose => {
      const children = Array.from({ length: 1_000 }, () =>
        vynn.createRoot(dispose => dispose)
      );
      const ordered = reverse ? children.reverse() : children;

      for (const dispose of ordered) dispose();
      parentDispose();
      return ordered.length;
    });
    benchmarkSink = count;
  };

  const runSolidSiblingDisposal = (reverse: boolean) => {
    const count = solid.createRoot(parentDispose => {
      const children = Array.from({ length: 1_000 }, () =>
        solid.createRoot(dispose => dispose)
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
    benchmarkSink = (vynn.target.firstChild as HTMLElement | null)?.dataset.id;
  };

  const updateSolid = () => {
    solidList.setItems(solidReverse ? ascending : descending);
    solidReverse = !solidReverse;
    benchmarkSink = (solidList.target.firstChild as HTMLElement | null)?.dataset.id;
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
  const vynn = mountVynnList(ascending);
  const solidList = mountSolidList(ascending);
  let vynnChanged = false;
  let solidChanged = false;

  const updateVynn = () => {
    vynn.setItems(vynnChanged ? ascending : updated);
    vynnChanged = !vynnChanged;
    benchmarkSink = vynn.target.firstChild?.firstChild?.textContent ?? "";
  };

  const updateSolid = () => {
    solidList.setItems(solidChanged ? ascending : updated);
    solidChanged = !solidChanged;
    benchmarkSink = solidList.target.firstChild?.firstChild?.textContent ?? "";
  };

  try {
    updateVynn();
    updateSolid();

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
    benchmarkSink = vynn.target.firstChild?.firstChild?.textContent ?? "";
  };

  const updateSolid = () => {
    solidList.setItems(solidReverse ? ascending : descending);
    solidReverse = !solidReverse;
    benchmarkSink = solidList.target.firstChild?.firstChild?.textContent ?? "";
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
