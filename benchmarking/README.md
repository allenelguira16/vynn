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

## Cross-framework renderer comparison

Run the renderer comparison from the workspace root:

```sh
pnpm bench:renderer
```

The command builds Vynn's JSX workload, installs the pinned Solid 2.0.5 runtime
into the ignored `.cache/solid/` directory, and then runs the comparison under
Vitest + jsdom. It does not add Solid as a production or workspace dependency.

The two workloads render the same table and two dynamic text cells per row.
Both use reactive row stores and stable numeric row identities. Vynn exercises
its compiled keyed `.map()` component path. Solid uses `For` for keyed row
mapping to a matching `SolidRowItem` component (created through
`createComponent`), fine-grained render effects for its two cells, and a small
range-commit effect that places the returned row nodes in DOM order. This keeps row creation,
keyed reuse, reactive text updates, and DOM movement in the timed path while
avoiding the compiler-only `insert()` helper. The suite measures:

| Scenario | Rows | What is timed |
| --- | ---: | --- |
| Initial mount | 100, 1,000, 5,000 | Component execution, template creation/cloning, reactive setup, and DOM insertion |
| Single-row update | 1,000 | One row's dynamic text dependency update |
| All-row update | 1,000 | Mutating every row's value and flushing its dependent text bindings |
| Keyed reverse | 1,000 | Reordering the existing rows while preserving their identities |
| Append | 1,000 + 100 | Inserting 100 new keyed rows |
| Remove | 1,000 - 100 | Removing the first 100 keyed rows |
| Unmount | 1,000 | Disposing the renderer and removing the rendered subtree |

Each operation is warmed up and sampled repeatedly. The report records medians,
p95, and minimum times in milliseconds, and writes the machine-readable output to
`benchmarking/runtime/.cache/renderer-results.json`.

This is a renderer microbenchmark, not an end-to-end browser benchmark. jsdom
does not model browser layout, paint, native DOM memory, or event dispatch.
Solid's `For` reconciles stable object identities; Vynn's compiler-generated
keyed list reconciles the same stable records by their `id`. The benchmark does
not replace a browser-based JS Framework Benchmark run.

To run it in CI, push to the isolated `perf/renderer-vs-solid` branch. The
workflow uploads the JSON results as a build artifact.

## Memory profiling

Run `pnpm profile:memory` to profile the compiled, keyed 1,000-row component workload. The script compares it with matching DOM-only rows, forces V8 garbage collection before each sample, and reports mounted heap usage separately from post-unmount residual heap. It also repeats mount/unmount cycles to reveal retained-heap trends.

The workload is defined in `benchmarking/runtime/src/RowsPage.tsx`: it creates row objects, wraps them in `$store`, and renders a keyed `rows.map()` of `RowItem` components. Each row renders two dynamic text bindings. The Vite profile build uses the Vynn Oxc compiler and aliases the runtime imports to the source under test.

The default profile covers 100, 500, 1,000, 2,000, and 5,000 rows with five samples each, followed by ten 1,000-row mount/unmount cycles. To focus on the 1,000-row comparison, run:

```sh
pnpm profile:memory --rows=1000 --samples=5 --cycle-rows=1000 --cycles=10
```

The profiler measures Node/V8 heap using jsdom, not browser-native DOM memory or Chrome Task Manager. Use the same Node version and machine, close other memory-heavy applications, and compare master and candidate runs under equivalent conditions. Heap deltas after forced GC are the primary signal; RSS is affected by V8 and native allocator behavior.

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
