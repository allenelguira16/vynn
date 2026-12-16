# Vynn Vite plugin

The JSX transform is implemented in the separate, build-tool-independent
`@vynn/compiler` package. This package supplies the Vite adapter and the
integrated application/SSR plugins.

## Application integration

The Vynn Vite plugin is the application integration. App handling is enabled
by default: `vynn()` discovers the conventional application entry, generates
the client entry and document shell, and serves the application in development
and production. There is no `app: true` flag.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import vynn from "@vynn/vite";

export default defineConfig({
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "string",
      serverFunctions: true,
    }),
  ],
});
```

Calling `vynn()` without options creates a client-rendered application.
Enable `ssr: true` for server rendering, automatic hydration, lazy-module
preloads, and a generated request handler. The SSR render mode is configured
with `ssrMode`, which accepts `"string"` or `"stream"`. It defaults to `"stream"`.

Vynn discovers the application component from `src/App.*` or `src/app.*` and the
document component from `src/_document.*`. When the plugin generates an entry, the document
component is required. The application component returns the page content; the document component
owns the complete HTML shell, including `<html>`, `<head>`, and `<body>`.

Stylesheets are explicit: import them from the application, document, or another module in their
import graph. The plugin injects generated stylesheets, module preloads, and the client entry into
the authored document head. Projects can provide conventional `src/entry-client.*` and
`src/entry-server.*` files to customize their entries.

An authored `src/entry-server.*` may export an async `render(url, mode)` function. The plugin
passes the configured `ssrMode` as its second argument, so custom entries can use the same mode
as generated entries:

```tsx
import type { RenderMode } from "vynn";

import { renderToServer } from "@vynn/server";

export async function render(url: string, mode: RenderMode) {
  const data = await loadPageData(url);

  return renderToServer(
    () => Document({ children: App({ url, data }) }),
    mode,
  );
}
```

Every `renderToServer()` call creates one independent root Owner and returns an explicit result
containing `body` and `modules`. The module set remains live while the stream resolves lazy
boundaries. The generated request handler consumes these values directly; no request-scoped Owner
or async context wrapper is needed.

```tsx
// src/app.tsx
import "./styles.css";

export default function App() {
  return <main id="app">Hello from Vynn</main>;
}

// src/_document.tsx
import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
  return (
    <html lang="en">
      <head>
        <title>My Vynn app</title>
        <meta name="description" content="A Vynn application." />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
```

Rendering keeps the static document shell separate from the application.

- With the default `ssr: false`, Vynn executes `src/_document.tsx` on the server with
  `children: null`. Development requests use the document-only SSR environment, and production
  builds prerender the same component into `dist/client/index.html`. The browser entry does not
  execute the Document component; it mounts only `App` into the server-rendered
  `document.body` with `renderToDom()`. The application is client-rendered, not hydrated.
- With `ssr: true`, the server renders `Document({ children: () => App({ url }) })` as a
  complete HTML document. The browser imports both components and calls `hydrateToDom()` against
  `document`, claiming the existing document tree rather than mounting a second copy.

The client mount API intentionally accepts application Elements and DocumentFragments, not a
`Document`. Full-document hydration is a separate operation and explicitly accepts `document`.

During development with SSR enabled, changing either `src/app.tsx` or `src/_document.tsx`
restarts the Vite dev server. This recreates the client and SSR module environments so the next
document response uses the updated components. The browser reconnects to the restarted Vite server
and reloads the page.

With SSR enabled, Vynn:

- Runs SSR in development and builds the client and server environments.
- Generates the document response using the configured `ssrMode` (default: `"stream"`).
- Hydrates the application automatically in the browser.
- Tracks lazy modules and injects their required preload assets.
- Handles server-function requests when `serverFunctions` is enabled.
- Emits a Fetch-compatible handler and a Node adapter for custom servers.

## Custom Node server

The integrated application does not require Vite's development or preview
server. The generated Node adapter can be mounted in Express or another Node
HTTP server.

### Express development server

Vite can run in middleware mode while Vynn handles application requests:

```ts
import express from "express";
import { createServer } from "vite";

const app = express();
const vite = await createServer({
  server: { middlewareMode: true },
  appType: "custom",
});

app.use(vite.middlewares);
app.listen(3000);
```

### Express production server

The SSR app build emits:

- `dist/client/` for browser assets.
- `dist/server/index.js` with the universal `handleRequest(request)` handler.
- `dist/server/node.js` with `listener`, `createListener(options)`, and
  `handleRequest` Node exports.

Serve static assets before mounting the generated Node listener:

```ts
import compression from "compression";
import express from "express";
import sirv from "sirv";

import { listener } from "./dist/server/node.js";

const app = express();

app.use(compression(), sirv("./dist/client", { extensions: [] }));
app.use(listener);

app.listen(3000);
```

Mount the listener before request-body parsers so server-function POST bodies
remain available to Vynn. The listener adapts Node requests to Web Requests and
streams the returned Web Responses. It does not own your HTTP server, middleware,
or unrelated routes.

The universal handler can also be used directly by Bun, Deno, or another
Fetch-based server:

```ts
import { handleRequest } from "./dist/server/index.js";

const response = await handleRequest(request);
```

## Server functions

Server functions are optional. Enable them with `serverFunctions: true`:

```ts
import { defineConfig } from "vite";
import vynn from "@vynn/vite";

export default defineConfig({
  plugins: [vynn({ serverFunctions: true })],
});
```

Functions marked with a function-level `"use server"` directive are
transformed into RPC references in browser code. During `vite dev`, the plugin
registers the RPC endpoint as Vite middleware. The configured Vite `base`
is applied automatically, so server functions work when the app is mounted
below a path prefix.

A regular `vite build` emits `dist/client` plus
`dist/server/server.js` for the server-function handler. Vite preview mounts
that handler automatically. In a custom production server, import
`handleServerFunctionRequest` from `server/server.js` and pass incoming Web
Requests to it.

## Static document metadata

Document metadata belongs in `src/_document.tsx`. The compiler treats `title`, `meta`, and
`link` as ordinary JSX elements inside the document template. It does not hoist metadata out of
components or create route-level metadata registrations. Metadata therefore remains static for the
application document; route components should render page content only.

Vite-owned stylesheets, module preloads, and its development client are injected separately and
preserved when the document is mounted in the browser.
