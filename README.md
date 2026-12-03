# Vynn

Vynn is a TypeScript UI framework for building web interfaces with JSX and
fine-grained reactivity. Components are ordinary functions, state is explicit,
and the compiler lowers JSX into direct runtime operations rather than a
virtual-DOM element tree.

This repository contains the framework runtime, router, JSX compiler, Vite
integration, documentation site, and development benchmarks.

> **Development status:** Vynn is still in pre-release development. The package
> manifests currently use the placeholder version `0.0.0`, and the repository
> does not yet define a complete package publishing workflow. Treat the APIs and
> package installation details as pre-release until the release checklist is
> completed.

## Packages

| Package | Purpose |
| --- | --- |
| `vynn` | Core runtime, reactive primitives, components, context, lifecycle, rendering, hydration, and server APIs. |
| `vynn-router` | Client-side routing, nested layouts, dynamic and file-based routes, navigation, guards, and Standard Schema search validation. |
| `vynn-compiler` | Build-tool-independent, Oxc-powered JSX and TypeScript/JavaScript source transformation. |
| `vite-plugin-vynn` | Vite integration for application setup, JSX compilation, optional SSR/hydration, and optional server functions. |

The Vite plugin includes the compiler integration for standard Vite applications.
You normally do not need to configure `vynn-compiler` directly unless you are
integrating Vynn with another build system.

## Examples

The repository includes three independently runnable applications that demonstrate Vynn in
real application code:

- [Todo](examples/todo/README.md): introductory reactive state, derived values, forms, and lists.
- [Notes](examples/notes/README.md): context, shared state, CRUD workflows, and routing.
- [Pokédex](examples/pokedex/README.md): async reactivity, loading/error boundaries, lazy modules, and portals.

Run an application from the workspace root with its pnpm filter, for example
`pnpm --filter @vynn-examples/todo dev`. See [the examples guide](examples/README.md) for all
commands. `pnpm build` builds all three applications, and `pnpm smoke:examples` checks their
built SSR responses.

## Documentation

The documentation site lives in [`docs/vynn`](docs/vynn/). Its source pages
cover:

- [Getting started](docs/vynn/src/pages/docs/getting-started/introduction/page.tsx)
- [Core concepts and reactivity](docs/vynn/src/pages/docs/core-concepts/reactivity/page.tsx)
- [Async UI](docs/vynn/src/pages/docs/core-concepts/async-ui/page.tsx)
- [Routing and file-based routing](docs/vynn/src/pages/docs/routing/file-based-routing/page.tsx)
- [API overview](docs/vynn/src/pages/docs/reference/api/page.tsx)
- [Rendering and server functions](docs/vynn/src/pages/docs/guides/rendering/page.tsx)
- [Compiler and build tooling](docs/vynn/src/pages/docs/reference/compiler/page.tsx)

Package-level integration references are available in the
[Vite plugin guide](packages/vite-plugin/README.md),
[deployment host integration guide](packages/vite-plugin/HOST_INTEGRATION.md),
[router README](packages/vynn-router/README.md), and
[compiler README](packages/vynn-compiler/README.md).

## Workspace development

The repository uses pnpm workspaces. From the repository root:

```sh
pnpm install
pnpm --filter docs-vynn dev
```

Useful checks:

```sh
pnpm lint
pnpm test
pnpm typecheck
pnpm build
pnpm smoke:examples
pnpm --filter docs-vynn build
pnpm bench:runtime
pnpm bench:ssr
pnpm bench:compiler
pnpm bench:all
```

Run these commands from the repository root. The documentation build uses the
`docs-vynn` workspace package's build script; other package-specific scripts
and configuration remain in their package directories.

## Benchmarks

Vynn has separate internal benchmark suites for runtime reactivity, hydration,
server rendering, and compiler transformation. Run them from the workspace
root:

- `pnpm bench:runtime`: runtime, reactivity, and hydration workloads.
- `pnpm bench:ssr`: synchronous and asynchronous server-rendering workloads.
- `pnpm bench:compiler`: large JSX transformation and source-map workloads.
- `pnpm bench:all`: run all three suites.

See [the benchmark guide](benchmarking/README.md) for
methodology and same-machine baseline comparisons. These internal benchmarks
are not a substitute for browser-level cross-framework comparisons.

## Repository layout

- `packages/vynn-core`: workspace package named `vynn` with the core runtime code.
- `packages/vynn-router`: router package.
- `packages/vynn-compiler`: standalone JSX compiler.
- `packages/vite-plugin`: Vite app and SSR integration.
- `docs/vynn`: documentation site.
- `examples`: standalone Todo, Notes, and Pokédex applications with run instructions in [`examples/README.md`](examples/README.md).
- `benchmarking`: independent runtime, SSR, and compiler benchmark workspaces, each with its own package manifest, tooling, and baselines.

## Release readiness

Vynn is not yet presented as a stable package release. See
[`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) for the remaining
package, licensing, compatibility, validation, and publishing requirements.
