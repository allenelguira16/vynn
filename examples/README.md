# Vynn examples

These are small, self-contained applications showing how Vynn is used in normal application
code. They are a learning path, not an API catalogue: focused API examples and runtime edge-case
tests belong in the documentation and package test suites.

## Learning path

| Example | Level | What it demonstrates |
| --- | --- | --- |
| [Todo](todo/README.md) | Beginner | Reactive state, derived values, forms, events, and keyed lists |
| [Streaming SSR + Router](ssr/README.md) | Experimental | Request-aware SSR routing, nested layouts, lazy routes, params/search, guards, streaming async boundaries, and hydration |
| [Notes](notes/README.md) | Intermediate | Context, shared state, CRUD, effects, and file-based routing |
| [Pokédex](pokedex/README.md) | Advanced | Async reactivity, boundaries, lazy modules, portals, and remote data |

The Todo, Notes, and Pokédex applications use the production framework packages. The dedicated
Streaming SSR example uses the experimental compiler, renderer, server runtime, and Vite plugin.

## Requirements

Use the Node.js and pnpm versions configured by the repository CI (Node.js 26 and pnpm 11.17).

Install dependencies once from the repository root:

```sh
pnpm install
```

## Run an example

Run these commands from the repository root. All applications use port 3000, so stop the current
server before switching examples.

```sh
pnpm --filter ./examples/todo dev
pnpm --filter ./examples/notes dev
pnpm --filter ./examples/pokedex dev

# Experimental Streaming SSR application
pnpm check:new
pnpm --filter ./examples ssr:dev
```

Each application is available at [http://localhost:3000](http://localhost:3000).

## Build and smoke-test

Build the production applications:

```sh
pnpm build
pnpm --filter "./examples/*" build
```

The examples workspace has its own TypeScript check and production-preview SSR smoke test:

```sh
pnpm --filter ./examples check
pnpm --filter ./examples smoke
```

The smoke test checks successful HTML responses from the production apps and requests the Notes
detail route directly.

Build the experimental Streaming SSR example separately:

```sh
pnpm check:new
pnpm --filter ./examples ssr:build
pnpm --filter ./examples ssr:preview
```

The dedicated browser smoke test runs the SSR development server, checks deep-link route output,
lazy loading, params/search, guard redirects, not-found status, streaming patches, client-side
navigation, hydration, and the server-function RPC call:

```sh
pnpm --filter ./examples ssr:smoke
```

## Rendering mode

The SSR example uses the new plugin API:

```ts
vynn({ ssr: "stream" })
```

The default remains CSR:

```ts
vynn()
```

Use `ssr: "string"` when the complete HTML should be resolved before the response is sent.
Use `ssr: "stream"` to send the shell and subsequent asynchronous boundary patches.

The example keeps the rendering entry points visible: `src/entry-server.tsx` owns the server
render call, and `src/entry-client.tsx` owns client hydration. Production SSR bundling and
deployment adapters for the experimental stack are still under development.
