import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temp = mkdtempSync(join(tmpdir(), "vynn-package-smoke-"));
const packages: string[] = [
  "packages/vynn-reactivity",
  "packages/vynn-core",
  "packages/vite-render",
  "packages/vite-client",
  "packages/vite-server",
  "packages/vynn-server-function",
  "packages/vynn-router",
  "packages/vynn-compiler",
  "packages/vite-plugin",
];

type CommandFailure = {
  stdout?: string | Buffer;
  stderr?: string | Buffer;
};

function run(command: string, args: string[], cwd = root): string {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const failure = error as CommandFailure;
    const stdout = failure.stdout?.toString() ?? "";
    const stderr = failure.stderr?.toString() ?? "";
    throw new Error(
      `Command failed: ${command} ${args.join(" ")}\n${stdout}\n${stderr}`,
      { cause: error },
    );
  }
}

try {
  writeFileSync(
    join(temp, "package.json"),
    JSON.stringify({ name: "vynn-package-smoke", private: true, type: "module" }, null, 2),
  );

  const tarballs: string[] = [];
  for (const directory of packages) {
    const before = new Set(readdirSync(temp).filter((name) => name.endsWith(".tgz")));
    run("pnpm", ["pack", "--pack-destination", temp], resolve(root, directory));
    const created = readdirSync(temp).filter(
      (name) => name.endsWith(".tgz") && !before.has(name),
    );
    assert.equal(created.length, 1, `Expected one tarball from ${directory}`);
    tarballs.push(join(temp, created[0]));
  }

  run(
    "npm",
    [
      "install",
      "--prefix",
      temp,
      "--no-save",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      ...tarballs,
      "vite@^8.3.5",
      "typescript@^7.0.2",
      "@types/node@^26.6.3",
    ],
    temp,
  );

  const smoke = `
import assert from "node:assert/strict";

const core = await import("vynn");
const jsxRuntime = await import("vynn/jsx-runtime");
const render = await import("@vynn/render");
const reactivity = await import("@vynn/reactivity");
const client = await import("@vynn/client");
const server = await import("@vynn/server");
const serverFunctionClient = await import("@vynn/server-function/client");
const serverFunctionServer = await import("@vynn/server-function/server");
const serverFunctionSerialization = await import("@vynn/server-function/serialization");
const node = await import("@vynn/server/node");
const router = await import("vynn-router");
const compiler = await import("vynn-compiler");
const compilerServer = await import("vynn-compiler/server-functions");
const plugin = await import("vite-plugin-vynn");

assert.equal(typeof core.$state, "function");
assert.ok(jsxRuntime);
assert.equal(typeof render.$insert, "function");
assert.equal(typeof reactivity.$state, "function");
assert.equal(typeof client.hydrateToDOM, "function");
assert.equal(typeof server.renderToServer, "function");
assert.equal(typeof serverFunctionClient.createServerReference, "function");
assert.equal(typeof serverFunctionClient.invokeServerFunction, "function");
assert.equal(typeof serverFunctionServer.createServerFunctionHandler, "function");
assert.equal(typeof serverFunctionServer.ServerFunctionError, "function");
assert.equal(typeof serverFunctionSerialization.serializeServerFunctionValue, "function");
assert.equal(typeof serverFunctionSerialization.deserializeServerFunctionValue, "function");
const serverRendered = await server.renderToServer(
  () => render.$cmpnt(() => "Server package rendered without DOM")(),
  "string",
);
assert.match(serverRendered.body, /Server package rendered without DOM/);
assert.equal(typeof node.createListener, "function");
assert.equal(typeof router.createRouter, "function");
assert.equal(typeof compiler.transformVynnOxc, "function");
assert.equal(typeof compilerServer.transformServerFunctions, "function");
assert.equal(typeof plugin.default, "function");
assert.ok(Array.isArray(plugin.default({ ssr: true })));

const transformed = compiler.transformVynnOxc(
  "export const App = () => <main>Hello</main>;",
  "app.tsx",
);
assert.ok(transformed.length > 0);
`;

  run(process.execPath, ["--input-type=module", "-e", smoke], temp);


  const browserProject = join(temp, "browser-consumer");
  mkdirSync(browserProject);
  writeFileSync(
    join(browserProject, "index.html"),
    '<!doctype html><html><body><main id="app"></main><script type="module" src="/main.js"></script></body></html>\n',
  );
  writeFileSync(
    join(browserProject, "main.js"),
    `import { $state } from "vynn";
import { $insert } from "@vynn/render";
import { hydrateToDOM } from "@vynn/client";

const count = $state(0);
globalThis.__vynnBrowserBuild = [$insert, hydrateToDOM, count.value];
`,
  );
  run(
    process.execPath,
    [join(temp, "node_modules/vite/bin/vite.js"), "build", "--outDir", join(browserProject, "dist")],
    browserProject,
  );

  writeFileSync(
    join(temp, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ESNext",
          module: "ESNext",
          moduleResolution: "Bundler",
          jsx: "react-jsx",
          jsxImportSource: "vynn",
          strict: true,
          skipLibCheck: true,
          noEmit: true,
        },
        include: ["consumer.tsx"],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(temp, "consumer.tsx"),
    `import { $state, type RenderMode } from "vynn";
import { renderToDOM } from "@vynn/client";
import { renderToServer } from "@vynn/server";
import { createServerFunctionHandler, ServerFunctionError } from "@vynn/server-function/server";
import { invokeServerFunction } from "@vynn/server-function/client";
import { serializeServerFunctionValue } from "@vynn/server-function/serialization";
import { createListener } from "@vynn/server/node";
import { createRouter } from "vynn-router";
import { transformVynnOxc } from "vynn-compiler";
import vynn from "vite-plugin-vynn";

const count = $state(0);
const App = () => <main>{count.value}</main>;
const mode: RenderMode = "stream";
const routerFactory = createRouter;
const transformed = transformVynnOxc("const View = () => <div />;", "view.tsx");
const plugins = vynn({ ssr: true, ssrMode: mode });

void App;
void renderToDOM;
void renderToServer;
void createServerFunctionHandler();
void new ServerFunctionError("Not found");
void invokeServerFunction;
void serializeServerFunctionValue;
void createListener;
void routerFactory;
void transformed;
void plugins;
`,
  );

  run(
    process.execPath,
    [join(temp, "node_modules/typescript/bin/tsc"), "--project", join(temp, "tsconfig.json")],
    temp,
  );

  console.log("Published package smoke test passed: tarballs, runtime imports, and TypeScript.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
