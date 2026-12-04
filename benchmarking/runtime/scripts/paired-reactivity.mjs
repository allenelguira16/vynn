import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const masterBundlePath = process.env.VYNN_BENCH_MASTER_RUNTIME;
const candidateBundlePath = process.env.VYNN_BENCH_CANDIDATE_RUNTIME;

if (!masterBundlePath || !candidateBundlePath) {
  throw new Error(
    "Set VYNN_BENCH_MASTER_RUNTIME and VYNN_BENCH_CANDIDATE_RUNTIME.",
  );
}

const masterPath = resolve(masterBundlePath);
const candidatePath = resolve(candidateBundlePath);

for (const path of [masterPath, candidatePath]) {
  if (!existsSync(path)) {
    throw new Error(`Runtime benchmark bundle does not exist: ${path}`);
  }
}

const [masterRuntime, candidateRuntime] = await Promise.all([
  import(pathToFileURL(masterPath).href),
  import(pathToFileURL(candidatePath).href),
]);

let benchmarkSink;

function createOwnerFixture(runtime, setup) {
  const owner = runtime.createOwner(null);

  try {
    const run = runtime.runWithOwner(owner, setup);
    return {
      run,
      dispose: () => runtime.disposeOwner(owner),
    };
  } catch (cause) {
    runtime.disposeOwner(owner);
    throw cause;
  }
}

function createUntrackedProxyReads(runtime) {
  const items = runtime.$store(
    Array.from({ length: 1_000 }, (_, index) => ({
      profile: { score: index % 100 },
    })),
  );

  return {
    run() {
      let sum = 0;
      for (const item of items) sum += item.profile.score;
      benchmarkSink = sum;
    },
    dispose() {},
  };
}

function createTrackedStoreReads(runtime) {
  return createOwnerFixture(runtime, () => {
    const items = runtime.$store(
      Array.from({ length: 1_000 }, (_, index) => ({
        profile: { score: index % 100 },
      })),
    );
    const revision = runtime.$state(0);
    const total = runtime.$computed(() => {
      revision.value;

      let sum = 0;
      for (const item of items) sum += item.profile.score;
      return sum;
    });

    return () => {
      revision.value++;
      benchmarkSink = total.value;
    };
  });
}

function createGraphRetracking(runtime) {
  return createOwnerFixture(runtime, () => {
    const sources = Array.from({ length: 3_000 }, (_, index) =>
      runtime.$state(index),
    );
    const revision = runtime.$state(0);
    const total = runtime.$computed(() => {
      revision.value;

      let sum = 0;
      for (const source of sources) sum += source.value;
      return sum;
    });

    return () => {
      revision.value++;
      benchmarkSink = total.value;
    };
  });
}

function createHighFanOut(runtime) {
  return createOwnerFixture(runtime, () => {
    const source = runtime.$state(0);
    const derived = Array.from({ length: 1_000 }, (_, index) =>
      runtime.$computed(() => source.value + index),
    );

    return () => {
      source.value++;
      let sum = 0;
      for (const value of derived) sum += value.value;
      benchmarkSink = sum;
    };
  });
}

function runPairPass(masterRun, candidateRun, round, durationMs, collect) {
  const batchSize = 16;
  const started = performance.now();
  let masterDuration = 0;
  let candidateDuration = 0;
  let masterCount = 0;
  let candidateCount = 0;
  let block = 0;

  while (performance.now() - started < durationMs) {
    const masterFirst = (block + round) % 2 === 0;
    let blockStarted = performance.now();

    if (masterFirst) {
      for (let index = 0; index < batchSize; index++) masterRun();
      masterDuration += performance.now() - blockStarted;
      masterCount += batchSize;

      blockStarted = performance.now();
      for (let index = 0; index < batchSize; index++) candidateRun();
      candidateDuration += performance.now() - blockStarted;
      candidateCount += batchSize;
    } else {
      for (let index = 0; index < batchSize; index++) candidateRun();
      candidateDuration += performance.now() - blockStarted;
      candidateCount += batchSize;

      blockStarted = performance.now();
      for (let index = 0; index < batchSize; index++) masterRun();
      masterDuration += performance.now() - blockStarted;
      masterCount += batchSize;
    }

    block++;
  }

  if (!collect) return undefined;

  return {
    masterHz: masterCount / (masterDuration / 1_000),
    candidateHz: candidateCount / (candidateDuration / 1_000),
  };
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

async function compareWorkload(name, createFixture) {
  const master = createFixture(masterRuntime);
  const candidate = createFixture(candidateRuntime);
  const rounds = [];

  try {
    master.run();
    candidate.run();

    for (let round = 0; round < 5; round++) {
      // Alternate which implementation starts each block, including warmup.
      runPairPass(master.run, candidate.run, round, 250, false);
      const result = runPairPass(
        master.run,
        candidate.run,
        round,
        1_000,
        true,
      );
      const delta = (result.candidateHz / result.masterHz - 1) * 100;
      rounds.push({ ...result, delta });
    }
  } finally {
    candidate.dispose();
    master.dispose();
  }

  const masterMedian = median(rounds.map(round => round.masterHz));
  const candidateMedian = median(rounds.map(round => round.candidateHz));
  const deltaMedian = median(rounds.map(round => round.delta));
  const deltaMin = Math.min(...rounds.map(round => round.delta));
  const deltaMax = Math.max(...rounds.map(round => round.delta));

  console.log(
    `  ${name.padEnd(48)} ` +
    `${masterMedian.toFixed(0).padStart(10)} ` +
    `${candidateMedian.toFixed(0).padStart(10)} ` +
    `${(deltaMedian >= 0 ? "+" : "") + deltaMedian.toFixed(1) + "%"} ` +
    `(${deltaMin.toFixed(1)}% to ${deltaMax.toFixed(1)}%)`,
  );
  console.log(
    `    round deltas: ${rounds.map(round =>
      `${round.delta >= 0 ? "+" : ""}${round.delta.toFixed(1)}%`,
    ).join(", ")}`,
  );
}

console.log("Paired Vynn runtime comparison");
console.log("Five rounds; 250 ms warmup + 1,000 ms measurement per pair.");
console.log("Master and candidate run in alternating 16-operation blocks.");
console.log("");
console.log(
  `  ${"Workload".padEnd(48)} ${"Master ops/s".padStart(10)} ` +
  `${"Candidate".padStart(10)} ${"Median delta".padEnd(13)} Round spread`,
);

await compareWorkload(
  "Untracked nested Proxy reads (1,000 records)",
  createUntrackedProxyReads,
);
await compareWorkload(
  "Tracked nested store aggregation (1,000 records)",
  createTrackedStoreReads,
);
await compareWorkload(
  "Graph cleanup/retracking (3,000 sources)",
  createGraphRetracking,
);
await compareWorkload(
  "High fan-out update (1,000 observers)",
  createHighFanOut,
);

if (benchmarkSink === undefined) {
  throw new Error("The paired benchmarks did not produce a result.");
}
