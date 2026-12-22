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
| `vynn` | Main public runtime and JSX entry point. |
| `@vynn/reactivity` | Fine-grained state, stores, derived values, effects, resources, and owner tracking. |
| `@vynn/render` | Rendering primitives shared by browser and server runtimes. |
| `@vynn/client` | Browser rendering and hydration runtime. |
| `@vynn/server` | Server rendering, request integration, and Node adapters. |
| `@vynn/server-function` | Server-function transport, serialization, and client/server entry points. |
| `@vynn/router` | Client-side routing, nested layouts, dynamic and file-based routes, navigation, and guards. |
| `@vynn/compiler` | Build-tool-independent, Oxc-powered JSX and TypeScript/JavaScript transformation. |
| `@vynn/vite` | Vite integration for application setup, JSX compilation, optional SSR/hydration, and server functions. |

The Vite plugin includes the compiler integration for standard Vite applications.
You normally do not need to configure `@vynn/compiler` directly unless you are
integrating Vynn with another build system.

## Examples

The repository includes three independently runnable applications that demonstrate Vynn in
real application code:

- [Todo](examples/todo/README.md): introductory reactive state, derived values, forms, and lists.
- [Notes](examples/notes/README.md): context, shared state, CRUD workflows, and routing.
- [Pokédex](examples/pokedex/README.md): async reactivity, loading/error boundaries, lazy modules, and portals.

Run an application from the workspace root with its pnpm filter, for example
`pnpm --filter ./examples/todo dev`. See [the examples guide](examples/README.md) for all
commands. The root `pnpm build` command builds the framework packages. Example and
Documentation builds are run separately, or as part of `pnpm check` for the docs site.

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
[Vite plugin guide](packages/vite/README.md),
[deployment host integration guide](packages/vite/HOST_INTEGRATION.md),
[router README](packages/@vynn/router/README.md), and
[compiler README](packages/@vynn/compiler/README.md).

## Workspace development

The repository uses pnpm workspaces. From the repository root:

```sh
pnpm install
pnpm --filter ./docs/vynn dev
```

### Build

The root build command builds the framework packages in dependency order:

```sh
pnpm build
```

Build the example applications or documentation separately when working on
them. Build the framework packages first because those projects consume the
generated distribution files:

```sh
pnpm --filter "./examples/*" build
pnpm --filter ./docs/vynn build
```

The root `pnpm check` command also builds the documentation site.

### Validation

The root scripts follow the same small-command approach used by Svelte:

```sh
pnpm build
pnpm check
pnpm lint
pnpm test
pnpm format
pnpm bench
```

`pnpm check` builds the framework packages, runs the package-owned TypeScript
checks, verifies the packed packages in an isolated consumer, and builds the
documentation site. Each framework and benchmark package owns its `check`
script, so its TypeScript configuration stays with the code it validates.

CI runs `pnpm check`, `pnpm lint`, and `pnpm test`. Example builds and
production SSR smoke tests remain available for local verification but are not
required CI gates. The Vite plugin test suite includes a production deployment
fixture that exercises SSR output, generated assets, and the Node adapter.

Use `pnpm format` to format files. Formatting is intentionally not part of
`pnpm lint` yet because the repository has existing formatting drift.

`pnpm bench` runs the runtime, SSR, and compiler benchmark suites. Benchmarks
are kept out of required pull-request CI. To run one suite, use its workspace
filter as documented in [the benchmark guide](benchmarking/README.md).

Run these commands from the repository root. Package-specific scripts and
configuration remain in their package directories.

## Benchmarks

Vynn has separate internal benchmark suites for runtime reactivity, hydration,
server rendering, and compiler transformation. Run all three from the workspace
root with `pnpm bench`. Individual suites can be run with their workspace
filters; see [the benchmark guide](benchmarking/README.md) for the commands,
methodology, and same-machine baseline comparisons. These internal benchmarks
are not a substitute for browser-level cross-framework comparisons.

## Repository layout

- `packages/vynn`: workspace package named `vynn` with the core runtime code.
- `packages/@vynn/router`: router package.
- `packages/@vynn/compiler`: standalone JSX compiler.
- `packages/vite`: Vite integration.
- `docs/vynn`: documentation site.
- `examples`: standalone Todo, Notes, and Pokédex applications with run instructions in [`examples/README.md`](examples/README.md).
- `benchmarking`: independent runtime, SSR, and compiler benchmark workspaces, each with its own package manifest, tooling, and baselines.

## Release readiness

Vynn is not yet presented as a stable package release. See
[`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) for the remaining
package, licensing, compatibility, validation, and publishing requirements.
