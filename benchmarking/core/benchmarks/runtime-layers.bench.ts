import { test } from "vitest";

import * as vynnRuntime from "../.cache/vynn-core-bench/core-runtime.js";
import * as solidRuntime from "../.cache/solidjs-bench/solid-runtime.js";

const {
  $attr: vynnAttr,
  $computed: vynnComputed,
  $spread: vynnSpread,
  $state: vynnState,
  $store: vynnStore,
  batch: vynnBatch,
  createOwner: vynnCreateOwner,
  createRoot: vynnCreateRoot,
  disposeOwner: vynnDisposeOwner,
  registerCleanup: vynnRegisterCleanup,
  runWithOwner: vynnRunWithOwner
} = vynnRuntime;

const {
  createRoot: solidCreateRoot,
  createSignal: solidCreateSignal,
  createEffect: solidCreateEffect,
  flush: solidFlush,
  onCleanup: solidOnCleanup
} = solidRuntime;

type RecordValue = {
  id: number;
  profile: {
    score: number;
  };
};

let benchmarkSink: unknown;

function createRecords(): RecordValue[] {
  return Array.from({ length: 1_000 }, (_, index) => ({
    id: index,
    profile: { score: index % 100 }
  }));
}

function sumRecords(records: readonly RecordValue[]): number {
  let total = 0;
  for (let index = 0; index < records.length; index++) {
    total += records[index]!.profile.score;
  }
  return total;
}

test("core store proxy and dependency costs", async ({ bench }) => {
  const plainRecords = createRecords();
  const storeRecords = vynnStore(createRecords());

  const readPlainRecords = () => {
    benchmarkSink = sumRecords(plainRecords);
  };
  const readStoreRecords = () => {
    benchmarkSink = sumRecords(storeRecords);
  };

  readPlainRecords();
  readStoreRecords();

  await bench(
    "read 1,000 nested records from plain objects without tracking",
    readPlainRecords
  ).run();
  await bench(
    "read 1,000 nested records through $store proxies without tracking",
    readStoreRecords
  ).run();

  const owner = vynnCreateOwner(null);
  const tracked = vynnRunWithOwner(owner, () => {
    const plainRevision = vynnState(0);
    const storeRevision = vynnState(0);
    const plainTotal = vynnComputed(() => {
      plainRevision.value;
      return sumRecords(plainRecords);
    });
    const storeTotal = vynnComputed(() => {
      storeRevision.value;
      return sumRecords(storeRecords);
    });

    return {
      updatePlain() {
        plainRevision.value++;
        benchmarkSink = plainTotal.value;
      },
      updateStore() {
        storeRevision.value++;
        benchmarkSink = storeTotal.value;
      }
    };
  });

  try {
    tracked.updatePlain();
    tracked.updateStore();

    await bench(
      "recompute a tracked total across 1,000 plain records",
      tracked.updatePlain
    ).run();
    await bench(
      "recompute a tracked total across 1,000 nested $store records",
      tracked.updateStore
    ).run();
  } finally {
    vynnDisposeOwner(owner);
  }
});

test("core owner lifecycle with registered cleanup", async ({ bench }) => {
  const count = 1_000;

  const createAndDisposeVynn = () => {
    let cleaned = 0;
    const parent = vynnCreateOwner(null);
    const children = Array.from({ length: count }, () => {
      const child = vynnCreateOwner(parent);
      vynnRunWithOwner(child, () => {
        vynnRegisterCleanup(() => {
          cleaned++;
        });
      });
      return child;
    });

    for (let index = children.length - 1; index >= 0; index--) {
      vynnDisposeOwner(children[index]!);
    }
    vynnDisposeOwner(parent);
    benchmarkSink = cleaned;
  };

  const createAndDisposeSolid = () => {
    let cleaned = 0;

    solidCreateRoot(disposeParent => {
      const children = Array.from({ length: count }, () =>
        solidCreateRoot(disposeChild => {
          solidOnCleanup(() => {
            cleaned++;
          });
          return disposeChild;
        })
      );

      for (let index = children.length - 1; index >= 0; index--) {
        children[index]!();
      }
      disposeParent();
    });

    benchmarkSink = cleaned;
  };

  createAndDisposeVynn();
  createAndDisposeSolid();

  await bench(
    "create/dispose 1,000 Vynn owners with one cleanup each",
    createAndDisposeVynn
  ).run();
  await bench(
    "create/dispose 1,000 Solid owners with one cleanup each",
    createAndDisposeSolid
  ).run();

  if (benchmarkSink !== count) {
    throw new Error("The owner cleanup benchmark did not execute every cleanup.");
  }
});

test("core owner creation and teardown decomposition", async ({ bench }) => {
  const count = 1_000;

  const createAndDisposeBareOwners = () => {
    const parent = vynnCreateOwner(null);
    const children = Array.from({ length: count }, () => vynnCreateOwner(parent));

    for (let index = children.length - 1; index >= 0; index--) {
      vynnDisposeOwner(children[index]!);
    }
    vynnDisposeOwner(parent);
    benchmarkSink = children.length;
  };

  const createAndDisposeActivatedOwners = () => {
    const parent = vynnCreateOwner(null);
    const children = Array.from({ length: count }, () => {
      const child = vynnCreateOwner(parent);
      vynnRunWithOwner(child, () => {});
      return child;
    });

    for (let index = children.length - 1; index >= 0; index--) {
      vynnDisposeOwner(children[index]!);
    }
    vynnDisposeOwner(parent);
    benchmarkSink = children.length;
  };

  const createAndDisposeOwnersWithCleanup = () => {
    let cleaned = 0;
    const parent = vynnCreateOwner(null);
    const children = Array.from({ length: count }, () => {
      const child = vynnCreateOwner(parent);
      vynnRunWithOwner(child, () => {
        vynnRegisterCleanup(() => {
          cleaned++;
        });
      });
      return child;
    });

    for (let index = children.length - 1; index >= 0; index--) {
      vynnDisposeOwner(children[index]!);
    }
    vynnDisposeOwner(parent);
    benchmarkSink = cleaned;

    if (cleaned !== count) {
      throw new Error("The owner cleanup decomposition skipped a callback.");
    }
  };

  const createAndDisposeVynnRoots = () => {
    const created = vynnCreateRoot(disposeParent => {
      const children = Array.from({ length: count }, () =>
        vynnCreateRoot(disposeChild => disposeChild)
      );

      for (let index = children.length - 1; index >= 0; index--) {
        children[index]!();
      }
      disposeParent();
      return children.length;
    });
    benchmarkSink = created;
  };

  const createAndDisposeSolidRoots = () => {
    const created = solidCreateRoot(disposeParent => {
      const children = Array.from({ length: count }, () =>
        solidCreateRoot(disposeChild => disposeChild)
      );

      for (let index = children.length - 1; index >= 0; index--) {
        children[index]!();
      }
      disposeParent();
      return children.length;
    });
    benchmarkSink = created;
  };

  createAndDisposeBareOwners();
  createAndDisposeActivatedOwners();
  createAndDisposeOwnersWithCleanup();
  createAndDisposeVynnRoots();
  createAndDisposeSolidRoots();

  await bench("create/dispose 1,000 Vynn owners without callbacks", createAndDisposeBareOwners).run();
  await bench("create/dispose 1,000 Vynn owners with runWithOwner", createAndDisposeActivatedOwners).run();
  await bench("create/dispose 1,000 Vynn owners with one cleanup", createAndDisposeOwnersWithCleanup).run();
  await bench("create/dispose 1,000 public Vynn createRoot children", createAndDisposeVynnRoots).run();
  await bench("create/dispose 1,000 Solid createRoot children", createAndDisposeSolidRoots).run();
});

test("core dynamic attribute rendering", async ({ bench }) => {
  const count = 1_000;

  const vynn = vynnCreateRoot(dispose => {
    const rows = Array.from({ length: count }, () => {
      const state = vynnState("A");
      const element = document.createElement("div");
      vynnAttr(element, "data-value", () => state.value);
      return { state, element };
    });
    return { dispose, rows };
  });

  const solid = solidCreateRoot(dispose => {
    const rows = Array.from({ length: count }, () => {
      const [read, write] = solidCreateSignal("A");
      const element = document.createElement("div");
      solidCreateEffect(
        () => read(),
        value => element.setAttribute("data-value", value)
      );
      return { write, element };
    });
    return { dispose, rows };
  });

  let vynnChanged = false;
  let solidChanged = false;

  const updateVynn = () => {
    const value = vynnChanged ? "A" : "B";
    vynnChanged = !vynnChanged;
    vynnBatch(() => {
      for (const row of vynn.rows) row.state.value = value;
    });
    benchmarkSink = vynn.rows[count - 1]!.element.getAttribute("data-value");
  };

  const updateSolid = () => {
    const value = solidChanged ? "A" : "B";
    solidChanged = !solidChanged;
    solidFlush(() => {
      for (const row of solid.rows) row.write(value);
    });
    benchmarkSink = solid.rows[count - 1]!.element.getAttribute("data-value");
  };

  try {
    updateVynn();
    updateSolid();

    await bench(
      "update 1,000 dynamic attributes through Vynn $attr",
      updateVynn
    ).run();
    await bench(
      "update 1,000 dynamic attributes through Solid effects",
      updateSolid
    ).run();

    if (
      vynn.rows[0]?.element.getAttribute("data-value") !== "A" &&
      vynn.rows[0]?.element.getAttribute("data-value") !== "B"
    ) {
      throw new Error("The Vynn attribute benchmark did not update its DOM.");
    }
    if (
      solid.rows[0]?.element.getAttribute("data-value") !== "A" &&
      solid.rows[0]?.element.getAttribute("data-value") !== "B"
    ) {
      throw new Error("The Solid attribute benchmark did not update its DOM.");
    }
  } finally {
    vynn.dispose();
    solid.dispose();
  }
});

test("core dynamic prop spreading", async ({ bench }) => {
  const count = 1_000;
  const root = vynnCreateRoot(dispose => {
    const rows = Array.from({ length: count }, () => {
      const state = vynnState("A");
      const element = document.createElement("div");
      vynnSpread(element, () => ({
        "data-value": state.value,
        "aria-label": state.value
      }));
      return { state, element };
    });
    return { dispose, rows };
  });

  let changed = false;
  const update = () => {
    const value = changed ? "A" : "B";
    changed = !changed;
    vynnBatch(() => {
      for (const row of root.rows) row.state.value = value;
    });
    benchmarkSink = root.rows[count - 1]!.element.getAttribute("aria-label");
  };

  try {
    update();
    await bench(
      "update 1,000 reactive prop objects through Vynn $spread",
      update
    ).run();

    if (
      root.rows[0]?.element.getAttribute("data-value") !== "A" &&
      root.rows[0]?.element.getAttribute("data-value") !== "B"
    ) {
      throw new Error("The Vynn spread benchmark did not update its DOM.");
    }
  } finally {
    root.dispose();
  }
});

void benchmarkSink;
