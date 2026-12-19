import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import inspector from "node:inspector";
import { JSDOM } from "jsdom";

function readPositiveIntegerOption(name, fallback) {
  const argument = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (!argument) return fallback;

  const value = Number(argument.slice(name.length + 3));
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("--" + name + " must be a positive safe integer.");
  }

  return value;
}

function installDOMGlobals() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    Document: dom.window.Document,
    DocumentFragment: dom.window.DocumentFragment,
    Text: dom.window.Text,
    Comment: dom.window.Comment,
    HTMLElement: dom.window.HTMLElement,
    HTMLTemplateElement: dom.window.HTMLTemplateElement,
    MutationObserver: dom.window.MutationObserver,
    DOMParser: dom.window.DOMParser,
    NodeFilter: dom.window.NodeFilter,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
  });

  return dom;
}

function post(session, method, params = {}) {
  return new Promise((resolve, reject) => {
    session.post(method, params, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

function mountRows(runtime, rowCount) {
  const mountPoint = document.createElement("div");
  document.body.append(mountPoint);

  const unmount = runtime.renderToDOM(
    () => runtime.RowsPage({ rowCount }),
    mountPoint,
  );

  return { mountPoint, unmount };
}

function assertRows(mountPoint, rowCount, label) {
  const actual = mountPoint.querySelectorAll("tbody > tr").length;
  if (actual !== rowCount) {
    throw new Error(label + ": expected " + rowCount + " rows, received " + actual + ".");
  }
}

async function captureProfile(session, callback) {
  await post(session, "Profiler.start");
  let profile;

  try {
    callback();
  } finally {
    profile = (await post(session, "Profiler.stop")).profile;
  }

  return profile;
}

function writeProfile(profile, fileName, label) {
  const outputPath = resolve(process.cwd(), ".cache", fileName);
  writeFileSync(outputPath, JSON.stringify(profile));

  const nodesById = new Map(profile.nodes.map((node) => [node.id, node]));
  const totals = new Map();

  for (let index = 0; index < profile.samples.length; index++) {
    const node = nodesById.get(profile.samples[index]);
    if (!node) continue;

    const frame = node.callFrame;
    const name = frame.functionName || "(anonymous)";
    const url = frame.url || "(runtime)";
    const line = frame.lineNumber >= 0 ? frame.lineNumber + 1 : 0;
    const column = frame.columnNumber >= 0 ? frame.columnNumber + 1 : 0;
    const key = name + "@" + url + ":" + line + ":" + column;
    totals.set(key, (totals.get(key) ?? 0) + (profile.timeDeltas[index] ?? 1000));
  }

  const top = [...totals.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 25)
    .map(([functionName, microseconds]) => ({
      function: functionName,
      selfTimeMs: Number((microseconds / 1000).toFixed(2)),
    }));

  console.log("\n" + label + " CPU profile, saved to " + outputPath);
  console.table(top);
}

async function main() {
  const rowCount = readPositiveIntegerOption("rows", 1_000);
  const cycles = readPositiveIntegerOption("cycles", 5);
  const dom = installDOMGlobals();
  const runtime = await import("../.cache/vynn-runtime-bench/runtime.js");

  if (typeof runtime.RowsPage !== "function" || typeof runtime.renderToDOM !== "function") {
    throw new Error("The compiled renderer workload is missing RowsPage or renderToDOM.");
  }

  // Warm template parsing and the runtime before sampling either phase.
  for (let index = 0; index < 2; index++) {
    const mounted = mountRows(runtime, rowCount);
    mounted.unmount();
    mounted.mountPoint.remove();
  }
  if (typeof globalThis.gc === "function") globalThis.gc();

  const session = new inspector.Session();
  session.connect();

  try {
    await post(session, "Profiler.enable");
    await post(session, "Profiler.setSamplingInterval", { interval: 1000 });

    const mountedRoots = [];
    const mountProfile = await captureProfile(session, () => {
      for (let index = 0; index < cycles; index++) {
        mountedRoots.push(mountRows(runtime, rowCount));
      }
    });

    for (const mounted of mountedRoots) {
      assertRows(mounted.mountPoint, rowCount, "Mount profile");
    }
    writeProfile(mountProfile, "renderer-mount.cpuprofile", "Mount");

    for (const mounted of mountedRoots) {
      mounted.unmount();
      mounted.mountPoint.remove();
    }
    if (typeof globalThis.gc === "function") globalThis.gc();

    const disposalRoots = [];
    for (let index = 0; index < cycles; index++) {
      const mounted = mountRows(runtime, rowCount);
      assertRows(mounted.mountPoint, rowCount, "Disposal profile setup");
      disposalRoots.push(mounted);
    }

    const disposalProfile = await captureProfile(session, () => {
      for (const mounted of disposalRoots) {
        mounted.unmount();
        mounted.mountPoint.remove();
      }
    });
    writeProfile(disposalProfile, "renderer-disposal.cpuprofile", "Disposal");

    for (const mounted of disposalRoots) {
      if (mounted.mountPoint.childNodes.length !== 0) {
        throw new Error("Disposal profile left rendered nodes attached.");
      }
    }
  } finally {
    session.disconnect();
    dom.window.close();
  }
}

await main();
