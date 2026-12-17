# @vynn/server

The server-side rendering package for the standalone Vynn runtime.

## Implemented

- A request-local server `RenderHost` and server-side node tree.
- Static and dynamic compiled-template parsing, including compiler slot anchors.
- HTML/SVG namespace handling.
- Attribute validation, URL-scheme checks, escaping, void-element handling, and raw HTML serialization.
- String rendering with retry of children that suspend through the reactive `NotReadyError` contract.
- Progressive HTML streaming for pending child reads and async boundaries, including rendered fallback content and template patches.
- Catch fallback patches for errors raised while rendering a resolved async-boundary patch. The framework supplies the nearest Owner-scoped Catch fallback renderer; unhandled errors or fallback-rendering failures still fail the stream.
- Request-signal cancellation while awaiting pending children or while a stream is active.
- Optional CSP nonce support for streaming bootstrap and patch scripts.
- Request-local resource IDs and snapshot collection for async `$state`, `$computed`, and `$store` values.
- Safe inline `$AD` resource snapshots in string mode and after all stream patches settle, with graph-aware tagged values that preserve cycles/repeated references and support application codecs registered through `vynn.registerResourceCodec`.
- Request-local module collection through the server host contract.
- Owner-scoped request context through `getRequestContext()`, including the incoming Request, abort signal, typed request-local values, cookie helpers, and the same mutable response status/headers returned with string and stream results.
- Compiled `"use server"` RPC with compiler-discovered function resolution, capture-aware implementations, tagged argument/return/error serialization, request validation, body-size limits, exact origin checks, CORS preflight handling, and shared middleware request context.
- Incremental SSR CSS/module preload rendering and safe head insertion for streamed module discoveries.
- A standalone Node HTTP adapter exposed from `@vynn/server/node`, independent of the renderer and reactivity package graphs.
- Correct HTML RCDATA handling for `title` and `textarea`, including text-safe serialization without comment separators. Pending reads inside RCDATA are awaited rather than streamed as comment-based patches.

## Remaining work

- Remaining client hydration parity work: richer mismatch diagnostics and full legacy application-hydration scheduling. The client already supports per-instance nested lazy SSR ranges and bounded hydration claims, as well as the `$AD` resource adapter.

The package consumes the renderer-neutral host contract from `@vynn/render`. It does not re-export renderer primitives or change the public application API, which remains owned by `vynn`.


## Tagged async resource snapshots

SSR keeps ordinary JSON trees in their native shape and uses a collision-safe `$vynn:async` graph envelope when tags or reference IDs are needed. It supports `undefined`, non-finite numbers, negative zero, BigInt, sparse arrays, Date, URL, URLSearchParams, RegExp, Map, Set, Error causes, ArrayBuffer, DataView, typed arrays, cycles, and repeated object references. Application-defined types use `vynn.registerResourceCodec` with the same stable codec registered in the client runtime.

Functions, symbols, accessors, unsupported classes, SharedArrayBuffer-backed views, and direct self-references inside a custom codec's serialized payload remain unsupported. Those resource entries are omitted from `$AD`, allowing client initialization to proceed.


## Document composition

The server renderer is intentionally generic. The application integration composes the static document component itself and passes that tree to `renderToServer()`.

For CSR shell generation, render the document without app children:

```ts
renderToServer(() => Document({ children: null }), "string");
```

For SSR, render the same document with the application as its children:

```ts
renderToServer(
  () => Document({ children: () => App({ url }) }),
  mode,
  request,
);
```

There are no document-specific public APIs in `@vynn/server`.

## Middleware

Export a default middleware function or an ordered array from
`src/middleware.ts`:

```ts
import type { VynnMiddleware } from "@vynn/server";

const middleware: VynnMiddleware = async (context, next) => {
  context.locals.set("request-started", Date.now());
  const response = await next();
  response.headers.set("x-rendered-by", "vynn");
  return response;
};

export default middleware;
```

The generated SSR handler composes middleware around document rendering.
Middleware receives the same request context as the rendered application,
including locals, cookies, signal, and response metadata. Use the explicit
`context` parameter after native `await`; `getRequestContext()` is only
active during synchronous Owner execution. A middleware can short-circuit by
returning or throwing a Fetch `Response`, and `next()` may only be called once.


## Request context

When `renderToServer()` receives a Fetch `Request` (directly or through
`ServerRenderOptions.request`), the render receives one Owner-scoped request
context. Read it with `getRequestContext()` from `@vynn/server`.

The context exposes `request`, `signal`, `response`, `cookies`, and
`locals`. Its response object is the same object returned in the
`SsrRenderResult`, so cookie writes, headers, and status changes are collected
by the generated Vite handler. The context is available again when Vynn retries
a pending child under its captured Owner. Native `await` does not implicitly
preserve Owner context; keep a reference to the context and pass it explicitly
to work that continues after an `await`.



## Server functions

Enable compiled `"use server"` references through the Vite integration:

```ts
import { defineConfig } from "vite";
import vynn from "vite-plugin-vynn";

export default defineConfig({
  plugins: [vynn({ runtime: "rewrite", ssr: true, serverFunctions: true })],
});
```

A server function uses the same function-level directive as the legacy runtime.
Arguments, lexical captures, return values, and structured errors use the tagged
RPC serializer. Only compiler-discovered function IDs are resolvable in Vite
builds. Request context is shared with app middleware when the function is
handled through the generated SSR entry.
