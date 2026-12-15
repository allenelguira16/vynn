# Vynn package boundaries

This document defines the intended split of `vynn-core` into four implementation
packages and the compatibility facade.

## Package graph

```text
@vynn/reactivity
       |
       v
 @vynn/runtime
    /     \
   v       v
@vynn/client  @vynn/server

       vynn
  public compatibility facade
```

The dependency edges point from the consumer to the package it depends on:

- `@vynn/runtime` depends on `@vynn/reactivity`.
- `@vynn/client` and `@vynn/server` depend on `@vynn/runtime` and,
  where needed, `@vynn/reactivity`.
- `vynn` aggregates the public exports and preserves the existing package
  subpaths. It is not a lower-level dependency of any implementation package.

There must be no dependency from reactivity to runtime, client, or server, and
no dependency between client and server.

## Ownership

### `@vynn/reactivity`

Owns the reactive graph and framework-independent reactive primitives:

- dependency tracking, computations, scheduling, batching, and untracking;
- `$state`, `$computed`, `$effect`, and `$store`;
- reactive refs and async derivation mechanics;
- the minimum lifetime/disposal machinery required by reactive computations.

It must not own DOM nodes, hydration IDs, SSR request state, provider values,
or framework component semantics. The current `Owner` implementation mixes
some of these concerns. Its generic parent/disposal behavior can remain in the
reactivity foundation, but provider context and renderer identity must move to
runtime/client/server-owned sidecars or explicit integrations.

### `@vynn/runtime`

Owns framework behavior shared by browser and server execution:

- component invocation and shared component contracts;
- provider/context APIs and framework-level owner scopes;
- `Await`, `Catch`, `lazy`, `Portal`, and error-boundary semantics;
- shared JSX types/runtime contracts and framework resource semantics that
  are not specific to DOM or SSR output.

It must not contain the DOM renderer or the server string/stream renderer.
It must also not become a convenient dumping ground for modules whose ownership
has not been decided.

### `@vynn/client`

Owns browser-specific behavior:

- DOM rendering and node insertion/replacement;
- DOM attributes/events and browser namespaces;
- hydration claims, hydration diagnostics, and DOM lifecycle integration;
- browser-only render effects and DOM resource hydration adapters.

It may consume runtime and reactivity APIs, but neither package may import it.

### `@vynn/server`

Owns server-specific behavior:

- string and streaming SSR;
- request/response context and server middleware;
- server rendering entry points and server-side resource serialization;
- server-function execution and server-specific transport.

It may consume runtime and reactivity APIs, but neither package may import it.

### `vynn` compatibility facade

The existing `vynn` package remains the default public entry point during
and after the migration. Its root export and established subpaths, including
`vynn/jsx-runtime`, `vynn/render`, `vynn/client`, `vynn/server`, and
server-function entry points, must continue to resolve.

The facade should re-export from the new packages rather than retain a second
implementation. Existing downstream packages such as the router and Vite
plugin should not need to know about the split unless they explicitly opt into
a lower-level package.

## Boundary rules

1. Reactivity must not import runtime, client, or server modules.
2. Runtime must not import client or server modules.
3. Client and server must not import each other.
4. Cross-package imports must use package entry points, not relative paths into
   another package's `src` directory.
5. Renderer-specific work must not be implemented as a generic reactive effect
   merely to avoid defining an integration boundary.
6. Integrations must not add allocations or indirection to the common
   dependency-track/notify path. Prefer cold-path adapters and static package
   composition over per-read hooks.
7. No package is considered extracted until its own typecheck/build and
   relevant tests pass independently.

## Migration sequence

1. **Boundary foundation:** establish this contract and identify all current
   cross-layer imports before moving implementation files.
2. **Reactive core:** extract the graph, computation scheduling, generic
   disposal, and reactive APIs. Replace current client/runtime reach-throughs
   with explicit integrations while preserving hot-path performance.
3. **Shared runtime:** extract component invocation, framework context, shared
   async/resource behavior, and JSX contracts on top of reactivity.
4. **Client and server:** move DOM/hydration and SSR/request-specific code into
   independent packages, keeping the two packages mutually independent.
5. **Facade and validation:** preserve all existing `vynn` exports, update
   internal consumers, build every package independently, run the complete
   test suite, and compare reactivity and renderer benchmarks against the
   pre-split baseline.

A phase is not complete merely because files have moved. Package boundaries,
runtime behavior, bundle output, and benchmark results all need verification.
