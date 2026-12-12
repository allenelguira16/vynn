import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { memoryUsage } from "node:process";
import { performance } from "node:perf_hooks";
import inspector from "node:inspector";

const DEFAULT_COUNT = 5_000;
const SAMPLE_INTERVAL = 512;
const MIB = 1024 * 1024;

function readCount() {
  const argument = process.argv.find((value) => value.startsWith("--count="));
  if (!argument) return DEFAULT_COUNT;

  const value = Number(argument.slice("--count=".length));
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("--count must be a positive safe integer.");
  }
  return value;
}

function roundMiB(bytes) {
  return Number((bytes / MIB).toFixed(3));
}

async function nextTurn() {
  await new Promise((resolveTurn) => setImmediate(resolveTurn));
}

async function collectGarbage() {
  if (typeof globalThis.gc !== "function") {
    throw new Error("Garbage collection is unavailable. Run with --expose-gc.");
  }
  for (let pass = 0; pass < 3; pass++) {
    globalThis.gc();
    await nextTurn();
  }
}

function aggregateAllocationStacks(profile) {
  const totals = new Map();

  function visit(node, parents = []) {
    const frame = node.callFrame;
    const stack = frame
      ? [
          ...parents,
          (frame.functionName || "(anonymous)") + "@" +
            (frame.url || "(runtime)") + ":" +
            (frame.lineNumber + 1) + ":" + (frame.columnNumber + 1),
        ]
      : parents;

    if (node.selfSize > 0 && frame) {
      const stackKey = stack.slice(-10).reverse().join("\\n  <- ");
      const current = totals.get(stackKey) ?? {
        allocationSite: stack[0],
        stack: stackKey,
        sampledBytes: 0,
      };
      current.sampledBytes += node.selfSize;
      totals.set(stackKey, current);
    }

    for (const child of node.children ?? []) visit(child, stack);
  }

  visit(profile.head);

  return [...totals.values()]
    .sort((left, right) => right.sampledBytes - left.sampledBytes)
    .slice(0, 40)
    .map((entry) => ({
      allocationSite: entry.allocationSite,
      stack: entry.stack,
      sampledAllocatedMiB: roundMiB(entry.sampledBytes),
      sampledAllocatedBytes: entry.sampledBytes,
    }));
}

function aggregateCPUProfile(profile) {
  const nodesById = new Map(profile.nodes.map(node => [node.id, node]));
  const parentById = new Map();

  for (const node of profile.nodes) {
    for (const childID of node.children ?? []) {
      parentById.set(childID, node.id);
    }
  }

  const functionTimes = new Map();
  const stackTimes = new Map();
  let sampledTimeUs = 0;

  for (let index = 0; index < profile.samples.length; index++) {
    const nodeID = profile.samples[index];
    const delta = profile.timeDeltas[index] ?? 0;
    if (delta <= 0) continue;
    sampledTimeUs += delta;

    const node = nodesById.get(nodeID);
    if (!node) continue;

    const frame = node.callFrame;
    const functionName = (frame.functionName || "(anonymous)") + "@" +
      (frame.url || "(runtime)") + ":" +
      (frame.lineNumber + 1) + ":" + (frame.columnNumber + 1);
    functionTimes.set(
      functionName,
      (functionTimes.get(functionName) ?? 0) + delta,
    );

    const stack = [];
    let currentID = nodeID;
    while (currentID !== undefined) {
      const current = nodesById.get(currentID);
      if (!current) break;
      const currentFrame = current.callFrame;
      stack.push(
        (currentFrame.functionName || "(anonymous)") + "@" +
          (currentFrame.url || "(runtime)") + ":" +
          (currentFrame.lineNumber + 1) + ":" +
          (currentFrame.columnNumber + 1),
      );
      currentID = parentById.get(currentID);
    }

    const stackKey = stack.slice(0, 10).join("\\n  <- ");
    stackTimes.set(stackKey, (stackTimes.get(stackKey) ?? 0) + delta);
  }

  const totalMs = sampledTimeUs / 1_000;
  const topFunctions = [...functionTimes.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 30)
    .map(([functionName, timeUs]) => ({
      functionName,
      sampledSelfMs: Number((timeUs / 1_000).toFixed(3)),
      sharePercent: totalMs === 0
        ? 0
        : Number((timeUs / sampledTimeUs * 100).toFixed(1)),
    }));

  const topStacks = [...stackTimes.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 25)
    .map(([stack, timeUs]) => ({
      stack,
      sampledMs: Number((timeUs / 1_000).toFixed(3)),
      sharePercent: totalMs === 0
        ? 0
        : Number((timeUs / sampledTimeUs * 100).toFixed(1)),
    }));

  return {
    sampledTimeMs: Number(totalMs.toFixed(3)),
    sampleCount: profile.samples.length,
    topFunctions,
    topStacks,
  };
}

async function profileComputedCreationCPU(runtime, count) {
  const { $computed, $state, createOwner, disposeOwner, runWithOwner } = runtime;
  const owner = createOwner(null);
  const source = runWithOwner(owner, () => $state(1));
  const getters = Array.from(
    { length: count },
    (_, index) => () => source.value + index,
  );
  const values = new Array(count);

  const session = new inspector.Session();
  session.connect();

  const post = (method, params = {}) =>
    new Promise((resolvePost, rejectPost) => {
      session.post(method, params, (error, result) => {
        if (error) rejectPost(error);
        else resolvePost(result);
      });
    });

  let profilerEnabled = false;
  let profilerStarted = false;
  let profile;

  try {
    await post("Profiler.enable");
    profilerEnabled = true;
    await post("Profiler.setSamplingInterval", { interval: 100 });
    await post("Profiler.start");
    profilerStarted = true;

    const start = performance.now();
    runWithOwner(owner, () => {
      for (let index = 0; index < count; index++) {
        values[index] = $computed(getters[index]);
      }
    });
    const elapsedMs = performance.now() - start;

    const stopped = await post("Profiler.stop");
    profilerStarted = false;
    profile = stopped.profile;

    let checksum = 0;
    for (let index = 0; index < count; index++) checksum += values[index].value;

    const aggregated = aggregateCPUProfile(profile);
    return {
      count,
      measuredElapsedMs: Number(elapsedMs.toFixed(3)),
      nsPerComputed: Number((elapsedMs * 1_000_000 / count).toFixed(1)),
      checksum,
      ...aggregated,
    };
  } finally {
    if (profilerStarted) {
      try {
        await post("Profiler.stop");
      } catch {
        // Preserve the original profiling error.
      }
    }
    if (profilerEnabled) {
      try {
        await post("Profiler.disable");
      } catch {
        // Preserve the original profiling error.
      }
    }
    session.disconnect();
    disposeOwner(owner);
    values.length = 0;
    await collectGarbage();
  }
}

async function main() {
  const count = readCount();
  const runtime = await import("../.cache/vynn-runtime-bench/runtime.js");
  const { $computed, $state, createOwner, disposeOwner, runWithOwner } = runtime;

  if (
    typeof $computed !== "function" ||
    typeof $state !== "function" ||
    typeof createOwner !== "function"
  ) {
    throw new Error("The Vynn benchmark runtime is missing reactivity exports.");
  }

  const owner = createOwner(null);
  const source = runWithOwner(owner, () => $state(1));

  // Prepare every user getter before sampling. The profile should measure
  // allocations performed by $computed and its runtime, not by the benchmark
  // callback that constructs these user functions.
  const getters = Array.from(
    { length: count },
    (_, index) => () => source.value + index,
  );
  const values = new Array(count);

  const createComputedValues = () => {
    for (let index = 0; index < count; index++) {
      values[index] = $computed(getters[index]);
    }
  };

  await collectGarbage();
  const beforeHeap = memoryUsage().heapUsed;

  const session = new inspector.Session();
  session.connect();

  const post = (method, params = {}) =>
    new Promise((resolvePost, rejectPost) => {
      session.post(method, params, (error, result) => {
        if (error) rejectPost(error);
        else resolvePost(result);
      });
    });

  let samplingStarted = false;
  let samplingStopped = false;
  let profile;

  try {
    await post("HeapProfiler.enable");
    await post("HeapProfiler.startSampling", {
      samplingInterval: SAMPLE_INTERVAL,
      includeObjectsCollectedByMajorGC: true,
    });
    samplingStarted = true;

    runWithOwner(owner, createComputedValues);

    const result = await post("HeapProfiler.stopSampling");
    samplingStopped = true;
    profile = result.profile;
  } finally {
    if (samplingStarted && !samplingStopped) {
      try {
        await post("HeapProfiler.stopSampling");
      } catch {
        // Preserve the original profiling failure.
      }
    }
    session.disconnect();
  }

  let checksum = 0;
  for (let index = 0; index < count; index++) {
    checksum += values[index].value;
  }
  const afterHeap = memoryUsage().heapUsed;
  const allocationStacks = aggregateAllocationStacks(profile);

  const output = {
    node: process.version,
    count,
    environment: "Node.js, built Vynn runtime, no DOM",
    workload: "Owner-scoped $computed values with one shared $state dependency",
    userGetterSetup: "Pre-created before heap sampling",
    samplingIntervalBytes: SAMPLE_INTERVAL,
    liveHeapDeltaBytes: afterHeap - beforeHeap,
    liveHeapDeltaMiB: roundMiB(afterHeap - beforeHeap),
    estimatedLiveBytesPerComputed: Math.round((afterHeap - beforeHeap) / count),
    checksum,
    topAllocationStacks: allocationStacks,
  };

  const outputDirectory = resolve(process.cwd(), "benchmarking", "runtime", ".cache");
  mkdirSync(outputDirectory, { recursive: true });
  const outputPath = resolve(outputDirectory, "computed-allocation-profile.json");
  writeFileSync(outputPath, JSON.stringify(output, null, 2));

  console.log("Computed allocation profile (" + count.toLocaleString() + " values)");
  console.log("Live heap delta after creation: " + output.liveHeapDeltaMiB + " MiB");
  console.log(
    "Estimated live heap per computed: " +
      output.estimatedLiveBytesPerComputed.toLocaleString() + " bytes",
  );
  console.table(
    allocationStacks.slice(0, 25).map((entry) => ({
      allocationSite: entry.allocationSite,
      "sampled MiB": entry.sampledAllocatedMiB,
      "sampled bytes": entry.sampledAllocatedBytes,
    })),
  );
  console.log("Detailed allocation stacks written to " + outputPath);

  disposeOwner(owner);
  values.length = 0;
  await collectGarbage();

  // Profile a fresh batch separately from heap sampling so the CPU profile
  // represents ordinary construction rather than the sampling profiler's work.
  const cpuCount = Math.max(count, 10_000);
  const cpuProfile = await profileComputedCreationCPU(runtime, cpuCount);
  const cpuOutputPath = resolve(outputDirectory, "computed-cpu-profile.json");
  writeFileSync(cpuOutputPath, JSON.stringify(cpuProfile, null, 2));

  console.log(
    "Computed creation CPU profile: " + cpuCount.toLocaleString() +
      " values in " + cpuProfile.measuredElapsedMs + " ms (" +
      cpuProfile.nsPerComputed + " ns/computed)",
  );
  console.table(cpuProfile.topFunctions.slice(0, 20));
  console.log("Detailed CPU profile written to " + cpuOutputPath);
}

await main();
