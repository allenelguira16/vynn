# @vynn/core

An independent implementation of the Vynn runtime, developed alongside the existing `vynn` package. It is intentionally isolated so the legacy runtime can remain stable while the new reactive graph and renderer are rebuilt.

## Current implementation

- **Reactive graph:** intrusive source/observer links, dependency reconciliation, memo/render/effect scheduling, batching, and untracking.
- **Reactive values:** `$state`, `$computed` (including Promise-backed getters), `$store`, `$effect`, and `$renderEffect`.
- **Ownership:** explicit owner trees, context, cleanup, and deterministic disposal.
- **Client renderer:** template creation, dynamic insertion, node/range reconciliation, attributes, events, spreads, conditional/list rendering, component lifetimes, and root mounting.
- **Hydration foundation:** static-template claiming and dynamic child-slot hydration through `hydrateToDOM`.
- **Server renderer:** server node primitives, compiler-template parsing, settled string rendering, progressive streaming patches, owner-scoped request/response context, and request-scoped lazy-module collection.
- **Server boundaries:** async child retries and `Catch` fallback handling in both string and streaming render paths.
- **Document head:** keyed SSR head entries and streaming updates when async boundaries register new declarations.
- **Components and context:** initial implementations of `Await`, `Catch`, lazy components, portals, providers, and head registration.

The compiler and examples still target the existing `vynn` package. This new package is not yet a drop-in replacement.

## Known gaps

- Hydration needs broader parity tests for nested, conditional, list, and async cases.
- SSR still needs wider streaming/head/HTML edge-case coverage and integration tests for middleware-driven request contexts.
- Async resource API compatibility and remaining lifecycle/error semantics need parity review.
- Bundle size, 1k/5k-row memory, update throughput, and package coverage targets still need dedicated measurements.

Do not switch compiler imports to `@vynn/core` until the correctness, DOM, SSR, hydration, and performance checks pass.

## Development

```sh
pnpm --filter @vynn/core check
pnpm --filter @vynn/core test
pnpm --filter @vynn/core build
```
