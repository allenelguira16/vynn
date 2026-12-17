# @vynn/reactivity

Vynn's framework-independent reactive runtime and lifecycle package.

This package owns the fine-grained dependency graph, state and derived values,
effects, stores, async tracking, resource identity, and Owner lifecycle system.
The Vynn renderer consumes this package rather than maintaining a second copy
of these primitives.

## Public API

- `$state`, `$computed`, `$effect`, and `$store`
- `batch`, `transaction`, and `untrack`
- `resolve` and `isPending`
- `onMount` and `onDestroy`
- `getOwner`, `createOwner`, `runWithOwner`, and `disposeOwner`

The package can be used independently for reactive state and lifecycle scopes.
When used with Vynn, the core runtime installs the optional renderer integration
for error-boundary routing and hydration-claim suppression. Async resource
serialization and hydration are therefore coordinated by the Vynn host.
