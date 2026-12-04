import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = 3000;
type Application = {
  name: string;
  directory: string;
  expected: string[];
};

type Preview = {
  child: ChildProcess;
  application: Application;
  getOutput: () => string;
  getSpawnError: () => Error | undefined;
};

const applications: Application[] = [
  {
    name: "Todo",
    directory: "todo",
    expected: ["Vynn Todo App", "Keep the little things moving."],
  },
  {
    name: "Notes",
    directory: "notes",
    expected: ["Vynn Notes", "Welcome to Vynn Notes"],
  },
  {
    name: "Pokédex",
    directory: "pokedex",
    expected: ["Vynn Pokédex", "Find your next favorite."],
  },
];

const children: Preview[] = [];

function startPreview(application: Application): Preview {
  const cwd = resolve(root, "examples", application.directory);
  const child = spawn(
    process.execPath,
    [
      resolve(cwd, "node_modules", "vite", "bin", "vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
    ],
    {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  let spawnError: Error | undefined;
  child.on("error", error => {
    spawnError = error;
    output = (output + error.message).slice(-5000);
  });

  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      output = (output + chunk).slice(-5000);
    });
  }

  const preview = {
    child,
    application,
    getOutput: () => output,
    getSpawnError: () => spawnError,
  };
  children.push(preview);
  return preview;
}

async function stopPreview(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;

  const stopped = await new Promise<boolean>(resolveExit => {
    const timeout = setTimeout(() => resolveExit(false), 5_000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolveExit(true);
    });
    child.kill("SIGTERM");
  });

  if (!stopped && child.exitCode === null && child.signalCode === null) {
    const killed = new Promise<boolean>(resolveExit => {
      const timeout = setTimeout(() => resolveExit(false), 5_000);
      child.once("exit", () => {
        clearTimeout(timeout);
        resolveExit(true);
      });
      child.kill("SIGKILL");
    });
    await killed;
  }
}

async function fetchReady(application: Application, preview: Preview, pathname = "/"): Promise<Response> {
  const url = `http://127.0.0.1:${port}${pathname}`;
  const deadline = Date.now() + 45_000;
  let lastError: unknown;

  while (Date.now() < deadline) {
    if (preview.getSpawnError()) {
      throw new Error(
        `Could not start ${application.name} preview: ${preview.getOutput()}`,
      );
    }
    if (preview.child.exitCode !== null || preview.child.signalCode !== null) {
      throw new Error(
        `${application.name} preview exited with code ${preview.child.exitCode} and signal ${preview.child.signalCode}.\n${preview.getOutput()}`,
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
    `Timed out waiting for ${application.name} preview at ${url}: ${String(lastError)}\n${preview.getOutput()}`,
  );
}

try {
  const responses: string[] = [];

  for (const application of applications) {
    const preview = startPreview(application);

    try {
      const response = await fetchReady(application, preview);
      const html = await response.text();
      assert.equal(
        response.status,
        200,
        `${application.name} should return HTTP 200. Response body: ${html.slice(0, 2000)}\n${preview.getOutput()}`,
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

      if (application.directory === "notes") {
        const detailResponse = await fetchReady(application, preview, "/1?type=all");
        assert.equal(detailResponse.status, 200, "Notes detail route should return HTTP 200");
        const detailHtml = await detailResponse.text();
        assert.ok(detailHtml.includes("Welcome to Vynn Notes"), "Notes deep route should render its selected note");
      }

      responses.push(application.name);
    } finally {
      await stopPreview(preview.child);
    }
  }

  console.log(`SSR smoke test passed: ${responses.join(", ")} and Notes /1?type=all.`);
} finally {
  await Promise.all(children.map(preview => stopPreview(preview.child)));
}
