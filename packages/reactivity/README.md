# @vynn/reactivity

The unified reactive runtime used by Vynn. This implementation replaces the
previous split graph, scheduler, lifecycle, and resource modules while keeping
the existing package name and public entry points.

## Runtime design

Writable values, derived values, resources, and effects share one graph node
model. Computations are also Owner nodes, so dependency tracking, lifecycle
cleanup, context, and disposal use the same ownership tree. Dependencies are
reconciled on every execution, including conditional branches.

The scheduler has three priorities:

1. Derived computations.
2. Synchronous render effects.
3. User effects, flushed in a microtask.

Batching drains derived and render work synchronously at the outermost boundary.
User effects are deferred and coalesced. Async computations are versioned,
abort stale work, and stage writes until the winning update commits. Generator
getters resume at explicit `yield` boundaries with dependency collection
restored.

The runtime retains compatibility aliases used by the existing renderer:
`Owner.id` maps to an identity-bearing Owner's ID, and `Owner.mount` points
to the same callback list as `Owner.mounts`.

## API

The package keeps the existing Vynn API: `$state`, `$computed`, `$store`,
`$effect`, `$renderEffect`, `batch`, `transaction`, `untrack`,
`resolve`, `isPending`, and the Owner lifecycle/context helpers.

Async state and computed getters receive an `AbortSignal`. Pending reads throw
`PendingReadError`, which extends `NotReadyError`. The package also exposes
request-scoped SSR context helpers for preflight work and response metadata.

## Validation

The runtime regression suite covers graph reconciliation, scheduler ordering,
async resource updates, hydration replay, store reactivity, Owner lifecycle,
speculative async scopes, and disposal.
