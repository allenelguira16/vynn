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

Run these commands from the repository root. The applications use separate ports, so they can also
run at the same time.

```sh
pnpm --filter @vynn-examples/todo dev
pnpm --filter @vynn-examples/notes dev
pnpm --filter @vynn-examples/pokedex dev
```

| Application | Development / preview port |
| --- | ---: |
| Todo | 3001 |
| Notes | 3002 |
| Pokédex | 3003 |

## Build and smoke-test

Build all three applications:

```sh
pnpm build
```

After building, run the production-preview SSR smoke test:

```sh
pnpm smoke:examples
```

The smoke test checks successful HTML responses from all three built apps and requests the Notes
detail route directly. It verifies server rendering and route handling. For real browser verification,
run the production Playwright suite after building the applications:

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

The browser suite covers hydration, reactive interactions, navigation and history, asynchronous
resources, lazy components, and Portal mounting against the actual production preview servers.
PokéAPI is replaced with deterministic fixtures, so the tests do not depend on external services.

## Shared setup

All three applications use the integrated Vynn Vite plugin with streaming SSR enabled. The plugin
also performs client hydration automatically. Server functions are not enabled because these
applications do not call server-only functions; see the
[server functions guide](../docs/vynn/src/pages/docs/guides/server-functions/page.tsx) for that
workflow.
