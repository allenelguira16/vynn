# Vynn internal benchmarks

These suites measure Vynn's implementation details so changes can be checked for
performance regressions. They are deliberately separate from the example
applications and from browser-level framework comparisons.

## Run

From the workspace root:

```sh
pnpm bench
pnpm --filter ./benchmarking/runtime bench
pnpm --filter ./benchmarking/core bench
pnpm --filter ./benchmarking/core size
pnpm --filter ./benchmarking/core memory
pnpm --filter ./benchmarking/ssr bench
pnpm --filter ./benchmarking/compiler bench
```

The runtime and core suites are intentionally separate. `benchmarking/runtime`
imports `packages/vynn-core` directly and remains the legacy-runtime baseline.
`benchmarking/core` builds against the published `@vynn/core` workspace
package exports, so its results measure the new implementation rather than the
untouched legacy package.

The core suite builds a client artifact with Vite and runs Vitest benchmarks
against that prebuilt bundle. It measures reactive graph propagation, store
dependency tracking, owner/computation lifecycle, direct DOM insertion, keyed
row mounting, stable keyed reorder, stable row-data updates, combined stable
reorder/update, and dynamic keyed row reconstruction. Stable-row workloads use
the runtime's stable row mode so the row DOM is retained while its own effects
update. Dynamic-row workloads deliberately re-run the row renderer and rebuild
its returned DOM subtree.

## Direct comparison against Solid 2.0

The core benchmark package also includes a direct runtime comparison against
Solid 2.0.5. It builds Solid's production browser entries into a separate
artifact, then runs both implementations under the same Vitest + jsdom process.
The comparison suite covers one-to-many and many-to-one reactive graphs,
owner creation/disposal, and keyed list mount, reorder, row-data update, and
combined reorder/update workloads.

The keyed-list comparison uses Vynn's stable keyed rows and Solid's keyed
`For`, both keyed by the same numeric item ID. The Solid row renderer uses a
tracked effect to update the row text, matching Vynn's row-local insertion
effect. Dynamic row reconstruction remains a Vynn-only diagnostic because
Solid's keyed `For` intentionally preserves row identity; treating that as the
same workload would compare different semantics.

The memory diagnostic measures stable keyed rows for both runtimes. It retains
the existing Vynn-only dynamic-range measurements separately. All comparisons
here use Node + jsdom and exclude layout, paint, and browser frame timing. They
are useful for finding runtime-level gaps, not for making browser performance
claims.

The `size` command performs independent minified consumer builds for
state-only, reactivity, DOM rendering, and the complete client API, then reports
minified and gzip sizes.

The `memory` command uses Node's `--expose-gc` flag and jsdom to report V8 heap
deltas for 1,000 and 5,000 keyed rows in both stable-row and dynamic-row modes,
then the residual heap delta after disposal and forced garbage collection. It
is a retained-heap diagnostic for owner and DOM cleanup, not a real-browser
memory profile.

The legacy runtime suite builds its own client-runtime benchmark artifact with
Vite. The SSR suite builds a separate server artifact and uses native Node ESM
imports with Vitest's module runner disabled, so Vite's per-export getter
wrappers do not distort hot-path measurements. The compiler suite builds its
own artifact in the same way. Together, the suites measure:

| Area | Workload |
| --- | --- |
| Legacy store | Dynamic property dependencies and nested reads across 1,000 records |
| Legacy reactivity | One-to-many and many-to-one computed graphs |
| Legacy lifecycle | Creating and disposing 64 owners × 16 state/computed pairs per sample |
| Legacy effects | Synchronous render-effect updates |
| Legacy hydration | Scanning and releasing references for a 200-node tree |
| Core reactivity | One-to-many and many-to-one computed graphs |
| Core store | Dynamic key churn and nested reads across 1,000 records |
| Core lifecycle | Creating and disposing 64 owners × 16 state/computed pairs |
| Core DOM | Direct 1,000-node insertion, stable/dynamic row mounting, keyed movement and row updates |
| Core memory | V8 heap deltas for 1,000 and 5,000 stable/dynamic rows and post-disposal residual heap |
| SSR | String serialization of 1,000 rows and async boundary resolution with 32 resolved promises |

The compiler suite lives in `benchmarking/compiler/` and measures large JSX
module transformation and source-map generation with the module runner disabled.
This avoids counting Vitest's export-getter wrappers as compiler work.

## Bundle size

Run:

```sh
pnpm --filter ./benchmarking/core size
```

Each entry is built independently from the public `@vynn/core` exports so
shared chunks from another entry do not distort the feature-size comparison.
Gzip is calculated per emitted JavaScript file and summed for the entry.

## Compare against a local baseline

Vitest stores and replays benchmark results through `writeResult` and
`bench.from()`. Runtime, core, SSR, and compiler suites are independent private
workspace packages under `benchmarking/`, each with its own package scripts
and configuration. Build output is isolated under each suite's `.cache/`
directory. Baselines are machine-specific and should not be committed or
compared across different machines, operating systems, Node versions, or
substantially different power states.

Generate a baseline on the machine you intend to use for comparisons:

**PowerShell**

```powershell
$env:VYNN_BENCH_UPDATE_BASELINE = "1"
pnpm bench
Remove-Item Env:VYNN_BENCH_UPDATE_BASELINE
```

**Bash**

```sh
VYNN_BENCH_UPDATE_BASELINE=1 pnpm bench
```

Each suite writes snapshots into its own `.baselines/` directory. Those
directories are ignored by Git. On subsequent runs, a matching snapshot is
automatically loaded and Vitest interleaves the current and baseline
measurements.

Keep the baseline and candidate runs on the same machine. Avoid running
CPU-intensive applications during measurement. Refresh the baseline only when
you intentionally want to establish a new comparison point.

A baseline is a comparison aid, not a CI threshold. The CI workflow does not run benchmarks. Run them manually with `pnpm bench`.

## Interpreting results

Vitest reports throughput, mean duration, percentiles, sample count, and
relative margin of error. Prefer repeated trends across runs over a single
number. A result that improves one workload may regress another, so inspect
individual rows rather than reducing the entire suite to one score.

The lifecycle allocation workload includes garbage-collection costs and can
have a higher relative margin of error than the other workloads. Treat it as a
stress diagnostic; do not use a single run as a precise regression threshold.

The new core's DOM benchmarks use jsdom. They measure runtime insertion and
reconciliation behavior, not layout, style calculation, paint, or real-browser
frame time. The hydration workload in the legacy suite also uses jsdom. These
are Node-side implementation benchmarks, not browser-level framework
comparisons. The SSR workloads do not measure network throughput or
end-to-end server latency.

## What this does not measure

The internal suites do not establish that Vynn is faster than Svelte, Solid,
React, or another framework. Cross-framework claims need equivalent
implementations and a controlled browser environment. The
[JS Framework Benchmark](https://krausest.github.io/js-framework-benchmark/)
is a separate reference for that work; this repository does not currently
contain a Vynn implementation of that suite.
