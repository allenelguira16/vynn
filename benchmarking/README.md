# Vynn internal benchmarks

These suites measure Vynn's implementation details so changes can be checked for
performance regressions. They are deliberately separate from the example
applications and from browser-level framework comparisons.

## Run

From the workspace root:

```sh
pnpm bench:runtime
pnpm bench:ssr
pnpm bench:compiler
pnpm bench:all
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
pnpm bench:all
Remove-Item Env:VYNN_BENCH_UPDATE_BASELINE
```

**Bash**

```sh
VYNN_BENCH_UPDATE_BASELINE=1 pnpm bench:all
```

Each suite writes snapshots into its own `.baselines/` directory. Those
directories are ignored by Git.
On subsequent runs, a matching snapshot is automatically loaded and Vitest
interleaves the current and baseline measurements:

```sh
pnpm bench:all
```

Keep the baseline and candidate runs on the same machine. Avoid running
CPU-intensive applications during measurement. Refresh the baseline only when
you intentionally want to establish a new comparison point.

A baseline is a comparison aid, not a CI threshold. The CI workflow runs the
benchmarks to ensure the suites remain executable, but it does not fail builds
based on noisy timing differences.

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
