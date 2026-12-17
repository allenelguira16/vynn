# @vynn/reactivity

Framework-independent fine-grained reactivity and lifecycle primitives.

This package owns the reactive dependency graph, state and derived values,
effects, stores, async tracking, resource identity, and Owner lifecycle system.
It has no runtime dependency on the Vynn framework, renderer, or server.

## Public API

- `$state`, `$computed`, `$effect`, and `$store`
- `batch`, `transaction`, and `untrack`
- `resolve` and `isPending`
- `onMount` and `onDestroy`
- `getOwner`, `createOwner`, `runWithOwner`, and `disposeOwner`

## Host integration

Standalone use requires no host configuration. Rendering frameworks may
optionally call `configureReactivityRuntime()` to provide error-boundary,
async-boundary, and hydration hooks. The package invokes these hooks when
available and falls back to framework-independent behavior when they are not.

Vynn configures this integration from its own runtime entry point. The
dependency direction stays one-way: the Vynn runtime depends on
`@vynn/reactivity`, never the other way around.
