# Vynn

Vynn is a TypeScript UI framework for building web interfaces with JSX and
fine-grained reactivity. Components are ordinary functions, state is explicit,
and the compiler lowers JSX into direct runtime operations rather than a
virtual-DOM element tree.

This repository contains the framework runtime, router, JSX compiler, Vite
integration, documentation site, examples, and development benchmarks.

> **Development status:** Vynn is still in pre-release development. Package
> manifests currently use the placeholder version `0.0.0`, and the repository
> does not yet define a complete package publishing workflow.

## Packages

| Package | Purpose |
| --- | --- |
| `vynn` | Consumer-facing framework API, components, context, lifecycle, and JSX integration. |
| `@vynn/reactivity` | Reactive graph, state, stores, computed values, effects, and Owner lifecycle. |
| `@vynn/render` | Renderer-neutral primitives used by compiler-generated output. |
| `@vynn/client` | Browser rendering, DOM operations, and hydration. |
| `@vynn/server` | String and streaming SSR, serialization, and server request APIs. |
| `@vynn/router` | Client-side routing, nested layouts, dynamic and file-based routes, navigation, and guards. |
| `@vynn/compiler` | Build-tool-independent, Oxc-powered JSX and TypeScript/JavaScript source transformation. |
| `@vynn/vite` | Vite integration for JSX compilation, application setup, SSR, hydration, and server functions. |

Application code normally imports the framework API from `vynn`. Compiler
output imports primitives from `@vynn/render`; client and server entry points
are explicit packages.

## Examples

The repository includes three independently runnable applications:

- [Todo](examples/todo/README.md): reactive state, derived values, forms, and lists.
- [Notes](examples/notes/README.md): context, shared state, CRUD workflows, and routing.
- [Pokédex](examples/pokedex/README.md): async reactivity, loading/error boundaries, lazy modules, and portals.

Run an application from the workspace root with its pnpm filter, for example
`pnpm --filter ./examples/todo dev`. See [the examples guide](examples/README.md)
for all commands.

## Documentation

The documentation site lives in [`docs/vynn`](docs/vynn/). Its source pages
cover getting started, reactivity, async UI, routing, rendering, API references,
and compiler/build tooling.

Package-level integration references are available in the
[Vite integration guide](packages/vite/README.md),
[deployment host integration guide](packages/vite/HOST_INTEGRATION.md),
[router README](packages/router/README.md), and
[compiler README](packages/compiler/README.md).

## Workspace development

The repository uses pnpm workspaces. From the repository root:

```sh
pnpm install
pnpm --filter ./docs/vynn dev
```

### Build and validation

Build all framework packages in dependency order:

```sh
pnpm build
pnpm check
pnpm lint
pnpm test
```

Build example applications or the documentation separately when working on
them:

```sh
pnpm --filter "./examples/*" build
pnpm --filter ./docs/vynn build
```

`pnpm check` builds the framework packages, runs package-owned TypeScript
checks, and builds the documentation site. CI runs the root check, lint, and
test commands.

### Benchmarks

Vynn has separate internal benchmark suites for runtime reactivity, renderer
operations, server rendering, and compiler transformation. Run them from the
workspace root with `pnpm bench`. See [the benchmark guide](benchmarking/README.md)
for commands and methodology. These are machine-specific internal comparisons,
not browser-level cross-framework certification.

## Repository layout

- `packages/reactivity`: reactive graph and Owner system.
- `packages/render`: shared renderer primitives and list/range reconciliation.
- `packages/client` and `packages/server`: platform-specific renderers.
- `packages/vynn`: consumer-facing framework API.
- `packages/router`, `packages/compiler`, and `packages/vite`: routing and build tooling.
- `docs/vynn`: documentation site.
- `examples`: standalone Todo, Notes, and Pokédex applications.
- `benchmarking`: runtime, SSR, and compiler benchmark workspaces.

See [the release checklist](docs/RELEASE_CHECKLIST.md) for remaining package,
licensing, compatibility, validation, and publishing requirements.
