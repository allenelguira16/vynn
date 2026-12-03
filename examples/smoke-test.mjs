import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const applications = [
  {
    name: "Todo",
    directory: "todo",
    port: 3001,
    expected: ["Vynn Todo App", "Keep the little things moving."],
  },
  {
    name: "Notes",
    directory: "notes",
    port: 3002,
    expected: ["Vynn Notes", "Welcome to Vynn Notes"],
  },
  {
    name: "Pokédex",
    directory: "pokedex",
    port: 3003,
    expected: ["Vynn Pokédex", "Find your next favorite."],
  },
];

const children = [];

function startPreview(application) {
  const cwd = resolve(root, "examples", application.directory);
  const child = spawn(
    process.execPath,
    [
      resolve(cwd, "node_modules", "vite", "bin", "vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(application.port),
      "--strictPort",
    ],
    {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  let spawnError;
  child.on("error", error => {
    spawnError = error;
    output = (output + error.message).slice(-5000);
  });

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", chunk => {
      output = (output + chunk).slice(-5000);
    });
  }

  children.push({
    child,
    application,
    getOutput: () => output,
    getSpawnError: () => spawnError,
  });
  return child;
}

async function fetchReady(application, childInfo, pathname = "/") {
  const url = `http://127.0.0.1:${application.port}${pathname}`;
  const deadline = Date.now() + 45_000;
  let lastError;

  while (Date.now() < deadline) {
    if (childInfo.getSpawnError()) {
      throw new Error(
        `Could not start ${application.name} preview: ${childInfo.getOutput()}`,
      );
    }
    if (childInfo.child.exitCode !== null || childInfo.child.signalCode !== null) {
      throw new Error(
        `${application.name} preview exited with code ${childInfo.child.exitCode} and signal ${childInfo.child.signalCode}.\n${childInfo.getOutput()}`,
      );
    }

    try {
      return await fetch(url, {
        headers: { accept: "text/html" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      lastError = error;
      await delay(250);
    }
  }

  throw new Error(
    `Timed out waiting for ${application.name} preview at ${url}: ${String(lastError)}\n${childInfo.getOutput()}`,
  );
}

try {
  for (const application of applications) startPreview(application);

  const responses = await Promise.all(
    applications.map(async (application, index) => {
      const response = await fetchReady(application, children[index]);
      const html = await response.text();
      assert.equal(
        response.status,
        200,
        `${application.name} should return HTTP 200. Response body: ${html.slice(0, 2000)}\n${children[index].getOutput()}`,
      );
      assert.match(
        response.headers.get("content-type") ?? "",
        /text\/html/i,
        `${application.name} should return HTML`,
      );
      for (const expected of application.expected) {
        assert.ok(
          html.includes(expected),
          `${application.name} SSR output should include: ${expected}`,
        );
      }
      assert.match(html, /type=["']module["']/i, `${application.name} should include its client entry`);
      return application.name;
    }),
  );

  const notes = applications.find(application => application.directory === "notes");
  const notesProcess = children.find(entry => entry.application.directory === "notes");
  const detailResponse = await fetchReady(notes, notesProcess, "/1?type=all");
  assert.equal(detailResponse.status, 200, "Notes detail route should return HTTP 200");
  const detailHtml = await detailResponse.text();
  assert.ok(detailHtml.includes("Welcome to Vynn Notes"), "Notes deep route should render its selected note");

  console.log(`SSR smoke test passed: ${responses.join(", ")} and Notes /1?type=all.`);
} finally {
  for (const { child } of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
}
