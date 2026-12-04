# Vynn examples

These are three small, self-contained applications showing how Vynn is used in normal application
code. They are a learning path, not an API catalogue: focused API examples and runtime edge-case
tests belong in the documentation and package test suites.

## Learning path

| Example | Level | What it demonstrates |
| --- | --- | --- |
| [Todo](todo/README.md) | Beginner | Reactive state, derived values, forms, events, and keyed lists |
| [Notes](notes/README.md) | Intermediate | Context, shared state, CRUD, effects, and file-based routing |
| [Pokédex](pokedex/README.md) | Advanced | Async reactivity, boundaries, lazy modules, portals, and remote data |

Each application is its own pnpm workspace package and can be run independently.

## Requirements

Use the Node.js and pnpm versions configured by the repository CI (Node.js 26 and pnpm 11.17).

Install dependencies once from the repository root:

```sh
pnpm install
```

## Run an example

Run these commands from the repository root. All three applications use port 3000 for development
and preview, so stop the current server before switching to another example.

```sh
pnpm --filter ./examples/todo dev
pnpm --filter ./examples/notes dev
pnpm --filter ./examples/pokedex dev
```

Each application is available at [http://localhost:3000](http://localhost:3000).

## Build and smoke-test

Build the framework packages first, then build all three applications:

```sh
pnpm build
pnpm --filter "./examples/*" build
```

The examples workspace has its own TypeScript check and production-preview SSR smoke test:

```sh
pnpm --filter ./examples check
pnpm --filter ./examples smoke
```

The smoke test checks successful HTML responses from all three built apps and requests the Notes
detail route directly. It runs the preview servers sequentially on port 3000, verifying server
rendering and route handling without requiring three ports. It is not a substitute for
browser-driven tests of hydration, interactions, or navigation.

## Shared setup

All three applications use the integrated Vynn Vite plugin with streaming SSR enabled. The plugin
also performs client hydration automatically. Server functions are not enabled because these
applications do not call server-only functions; see the
[server functions guide](../docs/vynn/src/pages/docs/guides/server-functions/page.tsx) for that
workflow.
