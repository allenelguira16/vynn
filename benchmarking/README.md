# Vynn internal benchmarks

These suites measure Vynn's implementation details so changes can be checked for
performance regressions. They are deliberately separate from the example
applications and from browser-level framework comparisons.

## Run

From the workspace root:

```sh
pnpm bench
pnpm --filter ./benchmarking/runtime bench
pnpm --filter ./benchmarking/ssr bench
pnpm --filter ./benchmarking/compiler bench
pnpm profile:memory
```

The runtime suite builds a client-runtime benchmark artifact with Vite, then runs
its Vitest benchmark files against that prebuilt bundle. The SSR suite builds a
separate server artifact and uses native Node ESM imports with Vitest's module
runner disabled, so Vite's per-export getter wrappers do not distort hot-path
measurements. The compiler suite builds its own artifact in the same way. Together,
the suites measure:

| Area | Workload |
| --- | --- |
| Store | Dynamic property dependencies and nested reads across 1,000 records |
| Reactivity | One-to-many and many-to-one computed graphs |
| Lifecycle | Creating and disposing 64 owners × 16 state/computed pairs per sample |
| Effects | Synchronous render-effect updates |
| Hydration | Scanning and releasing references for a 200-node tree |
| SSR | String serialization of 1,000 rows and async boundary resolution with 32 resolved promises |

The compiler suite lives in `benchmarking/compiler/` and measures large JSX
module transformation and source-map generation with the module runner disabled.
This avoids counting Vitest's export-getter wrappers as compiler work.

## Memory profiling

Run `pnpm profile:memory` to render an actual Vynn component at 100, 500, 1,000,
2,000, and 5,000 rows. Each size uses five measured samples by default. The
component lives in `benchmarking/runtime/src/RowsPage.tsx` and follows an
application-style structure: an `INITIAL_ROW_COUNT` of 1,000,
`createRows()`, `$store(createRows(rowCount))`, and a keyed
`rows.map((row) => <RowItem key={row.id} row={row} />)` list. Each
`RowItem` is a separate component that returns its own `<tr>` with dynamic
cells. The optional `rowCount` prop defaults to 1,000 and lets the profiler
exercise different list sizes. Vynn's Oxc JSX compiler transforms the components
before the runtime bundle is built, so the workload exercises the normal
component, keyed-list, owner, and template paths. There are no list mutations
or interactions, and the page returns plain JSX without a `Template` wrapper.

The row component's compiled `$template(markup)` factory is hoisted to module
scope and created once. Each `RowItem` instance invokes that factory to clone a
fresh row template, then resolves its cells through `$child()` and
`$sibling()` and establishes dynamic bindings through `$insert()`. The
profiler reports two additional startup measurements: runtime module import
(which includes the hoisted template-factory closures and bundle initialization)
and the cold first component mount (which includes the lazy parsing and caching
of template markup). Those values are reported separately from the warmed
row-count sweep. The module-import measurement is not an isolated measurement
of `$template()` alone.

The profiler also runs a DOM-only control with the same table structure, row
data shape, classes, and visible cell text, but without Vynn's component,
`$store`, keyed list, owners, template factories, or render effects. Both
workloads keep their source row data alive during the mounted sample. The
difference between their median heap deltas estimates the additional JavaScript
heap used by the compiled Vynn component. It is an approximation, not an exact
per-object allocation cost.

After the row-count comparison, the script mounts and unmounts the 1,000-row
Vynn component ten times by default. It records the heap delta after each
forced-GC cleanup and compares the median residual heap from the first three
cycles with the last three. A persistent upward trend is a reason to investigate
retained references; it is not, by itself, proof of a leak.

Each workload records a forced-GC baseline, memory while mounted, and memory
after unmounting and forcing GC again. The report includes V8 heap usage and
process RSS deltas. Heap measurements are the primary signal for JavaScript
retention. RSS can remain elevated after disposal because of V8 and native
allocator behavior, so it should not be treated as a direct leak indicator.

The row sizes, sample count, repeated-cycle row count, and cycle count can be
changed from the package directory:

```sh
pnpm --filter ./benchmarking/runtime profile:memory --rows=1000,2000 --samples=3 --cycle-rows=1000 --cycles=20
```

This is a Node + jsdom profile, not a real-browser memory benchmark. V8 heap
measurements include JavaScript objects and jsdom's DOM wrappers; process RSS
also includes Node, jsdom, and allocator overhead. Neither value isolates
browser-native DOM memory or maps directly to Chrome Task Manager's tab-memory
figure. Use a browser-specific profiling run for those measurements.

## Compare against a local baseline

Vitest stores and replays benchmark results through `writeResult` and
`bench.from()`. Runtime, SSR, and compiler suites are independent private
workspace packages under `benchmarking/`, each with its own `package.json`,
`vite.config.ts`, and `vitest.config.ts`. Build output is isolated under each
suite's `.cache/` directory. Baselines are machine-specific and should not be committed or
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
directories are ignored by Git.
On subsequent runs, a matching snapshot is automatically loaded and Vitest
interleaves the current and baseline measurements:

```sh
pnpm bench
```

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

These are Node-side implementation benchmarks. The hydration workload uses
jsdom; it is not a real-browser rendering benchmark. The SSR workloads do not
measure network throughput or end-to-end server latency.

## What this does not measure

The internal suites do not establish that Vynn is faster than Svelte, Solid,
React, or another framework. Cross-framework claims need equivalent
implementations and a controlled browser environment. The
[JS Framework Benchmark](https://krausest.github.io/js-framework-benchmark/)
is a separate reference for that work; this repository does not currently
contain a Vynn implementation of that suite.
