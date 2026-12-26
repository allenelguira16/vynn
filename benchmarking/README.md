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

## Memory profiling

Run `pnpm profile:memory` to compare the compiled, keyed 1,000-row inline-template workload in Vynn and Solid 2.0.5. The script also measures matching DOM-only rows, forces V8 garbage collection before each sample, and reports mounted heap usage separately from post-unmount residual heap. It repeats Vynn mount/unmount cycles to reveal retained-heap trends and samples Vynn allocation stacks.

The workload is defined in `benchmarking/runtime/src/RowsPage.tsx`: it creates row objects, wraps them in `$store`, and renders keyed `rows.map()` callbacks that return the `<tr>` directly. The Solid control now uses the same store shape and a real `For each={rows} keyed={(row) => row.id}` list, with an item accessor and the same two dynamic cell effects. The profile command installs pinned Solid 2.0.5 and `@solidjs/web` before running the comparison.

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


## Cross-framework reactivity comparison

Run `pnpm bench:reactivity` from the workspace root to compare Vynn's
reactivity primitives with Solid 2.0.5. The command builds the Vynn runtime
bundle, installs Solid into the ignored `benchmarking/runtime/.cache/solid/`
directory, and runs the comparison without a DOM.

The workloads cover unobserved signal writes, repeated tracked reads,
one-to-many effect and computed graphs, many-to-one computed graphs, a
100-level derived chain, a diamond graph, batched writes, dynamic dependency
switching, computed equality suppression, and create/dispose lifecycles. Vynn's
synchronous `$renderEffect` is compared with Solid's synchronous
`createRenderEffect`; this intentionally isolates graph and scheduler behavior
from DOM work. Setup is excluded from timed sections except in the explicit
create/dispose workloads.

Each scenario has three warm-up samples and nine measured samples. Execution
order alternates between frameworks to reduce systematic order bias. The report
includes median and p95 durations, nanoseconds per operation, and the Vynn to
Solid time ratio. A ratio above `1` means Vynn took longer; below `1` means
Vynn was faster. The detailed JSON report is written to
`benchmarking/runtime/.cache/reactivity-solid-results.json`.

This is a Node.js microbenchmark, not a browser or end-to-end application
benchmark. It does not cover asynchronous `$effect`, async resources, stores,
context, DOM bindings, hydration, or SSR. Use it to locate reactivity graph
costs, not as a universal framework ranking.

## What this does not measure

The Node-side reactivity comparison below covers selected primitive workloads,
not complete applications or UI rendering. Neither it nor the renderer
microbenchmark establishes that Vynn is faster than Svelte, Solid, React, or
another framework as a whole. Broader cross-framework claims need equivalent
applications and a controlled browser environment. The
[JS Framework Benchmark](https://krausest.github.io/js-framework-benchmark/)
is a separate reference for that work; this repository does not currently
contain a Vynn implementation of that suite.


## Cross-framework renderer comparison

Run `pnpm bench:renderer` from the workspace root to compare Vynn's compiled
keyed component rows with Solid 2.0.5. The command builds the Vynn workload,
installs Solid into the ignored `.cache/solid/` directory, and runs the
comparison under Vitest + jsdom. Solid is not added as a production or
workspace dependency.

Both workloads render a table with two dynamic cells per keyed row. Vynn uses
its compiler-lowered keyed `rows.map()` inline-row path. Solid uses keyed `For`
with an inline row callback, fine-grained render effects for the cells, and a
range-commit effect for DOM placement.
The suite validates rendered row count, order, and values after each operation.

The suite measures initial mount at 100, 1,000, and 5,000 rows; single-row and
all-row updates; keyed reverse; append and removal of 100 rows; and unmount.
Each measurement uses three warm-up samples and nine measured samples, and
reports median, p95, and minimum times in milliseconds. CI uploads the JSON
report as the `renderer-comparison` artifact.

This is a Node-side renderer microbenchmark, not a real-browser benchmark.
jsdom does not model browser layout, paint, native DOM memory, or event dispatch.
The Solid fixture uses the same component row abstraction and keyed reuse, but
its range commit is a small hand-authored DOM operation rather than compiler
output. Use the results to locate runtime costs, not as a universal framework
speed ranking.
