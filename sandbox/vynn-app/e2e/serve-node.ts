import express, { type RequestHandler } from "express";
import { createServer } from "node:http";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createListener } from "vynn/server/node";

const e2eRoot = dirname(fileURLToPath(import.meta.url));
const fixtureRoot = resolve(e2eRoot, "fixture");
const clientDirectory = resolve(fixtureRoot, "dist/client");
const serverEntry = resolve(fixtureRoot, "dist/server/index.js");
const port = Number(process.env.VYNN_E2E_NODE_PORT ?? 4174);

const generated = await import(pathToFileURL(serverEntry).href);
const handler = generated.default as
  | { fetch?: (request: Request) => Response | Promise<Response> }
  | undefined;

if (!handler || typeof handler.fetch !== "function") {
  throw new TypeError("The built Vynn SSR entry does not export a Fetch handler.");
}

const app = express();

app.use(
  express.static(clientDirectory, {
    index: false,
    immutable: true,
    maxAge: "1y",
  }),
);
app.use(createListener(handler.fetch) as RequestHandler);

const server = createServer(app);

server.listen(port, "127.0.0.1", () => {
  process.stdout.write("Vynn production Node host listening on " + port + "\n");
});
