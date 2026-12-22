# Vynn Streaming SSR + Router example

An experimental application demonstrating the VRE2 compiler, server renderer, client renderer,
Vite integration, and the new `@vynn-new/router` package.

## Run

From the repository root:

```sh
pnpm check:new
pnpm --filter ./examples ssr:dev
```

Open [http://localhost:3000](http://localhost:3000).

## What it demonstrates

The example uses one route declaration for SSR and CSR. The server router receives the incoming
request URL; the browser router starts from the current URL and then owns client-side history.

- **Nested layout:** the root route renders the shared navigation and a nested route outlet.
- **Lazy route:** `/about` is loaded with `lazy(() => import(...))`; SSR preloads the selected
  module before emitting the route.
- **Dynamic params:** `/users/:id` exposes the current ID through `$params.id`.
- **Search state:** the user page and `/search?q=...` demonstrate URL query values through
  `$search`.
- **Route guard:** `/users/0` redirects to `/about` from `beforeLoad`, on both the server and
  browser.
- **Not found:** unmatched paths render the configured not-found component and return HTTP 404.
- **Streaming and hydration:** the home page keeps the nested `Await` counter example. It sends
  server HTML first, applies async patches, then hydrates the existing DOM.
- **Server functions:** the home page demonstrates `saveMessage`; the lazy About route has a
  separate server function to verify its implementation is included in production before the
  route is visited.

Try these URLs directly, before the browser client starts:

| URL | Expected server result |
| --- | --- |
| `/` | Home page with streaming `Await` fallbacks |
| `/about` | Lazy About page |
| `/users/42?tab=activity` | User page with ID `42` and query value `activity` |
| `/users/0` | HTTP 302 redirect to `/about` |
| `/missing` | HTTP 404 not-found page |

## Application structure

- `src/App.tsx` declares the shared nested route tree and receives its starting `url`.
- `src/routes/` contains the layout pages, lazy About route, dynamic user route, search route,
  and not-found component.
- `src/entry-server.tsx` reads the request pathname and query string, then calls
  `renderToServer(() => App({ url }), mode, request)`.
- `src/entry-client.tsx` reads `window.location` and hydrates the same route tree with the
  current browser URL.
- `src/actions.ts` and `src/routes/about-action.ts` contain function-level `"use server"`
  actions compiled into client RPC references and server implementations. The About action is
  referenced only by the lazy About module.
- `index.html` declares the client entry script and the `#app` container that receives the
  server-rendered HTML.

The Vite SSR transform selects server implementations of router `Router`, `RouteOutlet`, and
`Link`, while the client entry keeps the DOM/navigation implementations. The application route
declarations and page components are shared.

## Configuration

The Vite plugin discovers `src/entry-server.*` and `src/entry-client.*` automatically:

```ts
import { defineConfig } from "vite";
import vynn from "@vynn-next/vite-plugin";

export default defineConfig({
  plugins: [vynn({ ssr: "stream", serverFunctions: true })]
});
```

The server entry exports `render(request, mode)`; the client entry calls `hydrate`. With
`serverFunctions: true`, the plugin also compiles function-level `"use server"` directives
and exposes the development RPC endpoint at `/__vynn/server-function`.

Use `ssr: "string"` for fully resolved HTML or `ssr: "stream"` for shell-first streaming.
Omitting `ssr` (or setting it to `false`) keeps the application CSR-only.

## Build, preview, and smoke tests

```sh
pnpm check:new
pnpm --filter ./examples ssr:build
pnpm --filter ./examples ssr:preview
pnpm --filter ./examples ssr:smoke
pnpm --filter ./examples ssr:production-smoke
```

The development browser smoke checks direct deep-link SSR responses, the lazy route, dynamic
parameters, search values, guard redirects, the not-found status, streaming patches, hydration,
client-side navigation, browser Back/Forward traversal, and server-function RPC from both the
home page and the lazy About route.

The production smoke starts Vite preview against the built output. It verifies streamed HTML,
the emitted client entry asset, deep links, redirects, 404 responses, the generated
server-function manifest, and a real RPC call to the function that belongs to the lazy About
route before that route has been requested.

## Production output and deployment boundary

A production build emits two separate environments:

- `dist/client/` contains `index.html`, browser chunks, styles, and Vite's client manifest.
- `dist/server/index.js` exports `handleRequest(request)` and a default Fetch handler
  (`{ fetch: handleRequest }`). The function accepts a Web `Request` and returns a Web
  `Response`, including streamed response bodies.
- `dist/server/server-functions-manifest.json` lists versioned server-function IDs, source
  module paths relative to the Vite root, and generated implementation export names. It is a
  server-side build artifact and should not be copied into the public client asset directory.

A deployment adapter can import `handleRequest` from the server entry and forward application
HTML requests and the configured server-function RPC endpoint to it. It should serve browser
assets from `dist/client/` as static files rather than forwarding asset requests to the SSR
handler. The handler uses Web Request/Response APIs; the adapter is responsible for integrating
those with its host's routing, streaming, and deployment lifecycle.

Vite preview exercises the built Fetch handler locally. This is a host-neutral integration
boundary, not a bundled adapter for a particular serverless or Node hosting platform.
