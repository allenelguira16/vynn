# @vynn-new/reactivity

An independent reactivity runtime for VRE2. The legacy `@vynn/reactivity`
package remains available and is not used as an implementation dependency.

## Runtime design

The runtime is built around one graph node model. Writable values, derived
values, and effects all subscribe to the same sources and are owned directly by
the active Owner. Dependencies are reconciled on every execution, including
conditional branches. The scheduler has three priorities:

1. Derived computations.
2. Synchronous render effects.
3. User effects, flushed in a microtask.

Batching drains derived and render work synchronously at the outermost boundary.
User effects are deferred and coalesced. The renderer runs mount callbacks for
the committed Owner tree after inserting or hydrating its root; Owner scopes
created later beneath a mounted tree are mounted after their insertion turn.
Disposing an Owner disposes its graph children, aborts in-flight resource work,
and runs cleanup callbacks in reverse creation order.

## API

The package retains the established Vynn API: `$state`, `$computed`,
`$store`, `$effect`, `$renderEffect`, `batch`, `transaction`,
`untrack`, `resolve`, `isPending`, and the Owner lifecycle/context helpers.

Async state and computed getters receive an `AbortSignal`. Promise results are
versioned so stale settlements cannot overwrite newer runs. Generator getters
are resumed at explicit `yield` boundaries with dependency collection restored.
A pending read throws `PendingReadError`, which extends `NotReadyError`.

## Integration status

This is the first VRE2 integration slice. The graph, scheduler, Owner lifecycle,
synchronous store proxy, async resource state, and hydration registry are
implemented independently. Compatibility and edge-case coverage will continue
to expand before this package replaces the legacy runtime.