import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = resolve(repoRoot, "e2e/fixtures/full-stack-app");
const vitePackageRoot = resolve(repoRoot, "packages/vite");
const viteCli = resolve(vitePackageRoot, "node_modules/vite/bin/vite.js");
const configFile = resolve(fixtureRoot, "vite.config.ts");
const clientDirectory = resolve(fixtureRoot, "dist/client");
const adapterPath = resolve(fixtureRoot, "dist/server/node.js");
const port = Number(process.env.PORT ?? 4173);

function runBuild() {
  return new Promise((resolveBuild, rejectBuild) => {
    const child = spawn(
      process.execPath,
      [viteCli, "build", "--config", configFile],
      {
        cwd: fixtureRoot,
        env: { ...process.env, NODE_ENV: "production" },
        stdio: "inherit",
      },
    );

    child.once("error", rejectBuild);
    child.once("exit", code => {
      if (code === 0) resolveBuild();
      else rejectBuild(new Error("The full-stack E2E fixture build exited with code " + code + "."));
    });
  });
}

function contentType(path) {
  switch (extname(path).toLowerCase()) {
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".html":
      return "text/html; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

await runBuild();

const adapter = await import(pathToFileURL(adapterPath).href);
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(
    new URL(request.url ?? "/", "http://127.0.0.1").pathname,
  );

  if (pathname === "/favicon.ico") {
    response.writeHead(204);
    response.end();
    return;
  }

  const relativePath = pathname.replace(/^\/+/, "");
  const assetPath = resolve(clientDirectory, relativePath);

  if (assetPath.startsWith(clientDirectory + sep)) {
    try {
      const info = await stat(assetPath);
      if (info.isFile()) {
        const body = await readFile(assetPath);
        response.writeHead(200, {
          "content-type": contentType(assetPath),
          "content-length": body.byteLength,
          "cache-control": "public, max-age=31536000, immutable",
        });
        response.end(body);
        return;
      }
    } catch {
      // Not a client asset. Let the generated SSR request handler respond.
    }
  }

  adapter.listener(request, response);
});

server.on("error", error => {
  console.error("[Vynn E2E server]", error);
  process.exitCode = 1;
});

server.listen(port, "127.0.0.1", () => {
  console.log("[Vynn E2E server] listening on http://127.0.0.1:" + port);
});

function shutdown() {
  server.close();
  server.closeAllConnections();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
