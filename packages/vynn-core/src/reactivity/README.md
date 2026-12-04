# Reactive runtime

Vynn uses one fine-grained reactive graph for synchronous and asynchronous computations. The graph is based on explicit source nodes and computation observers, with bidirectional subscription indexes and a shared scheduler.

## Runtime architecture

- A `Source` represents a readable dependency. A `Computation` represents work that subscribes to sources, such as a derived value, a renderer effect, or a normal effect.
- Sources keep the first two observers inline and promote to an array for higher fan-out. High-fan-out subscriptions have reverse indexes on their computations, allowing constant-time removal without allocating a separate link object for every dependency. Computations keep either a single source or a Set of sources for dependency deduplication.
- Writable `$state` cells and internal state cells use signal nodes. Computed values and effects use computations that subscribe to source nodes through the same graph.
- `$store` keeps its Proxy-based object ergonomics. Property reads lazily obtain a source keyed by the raw target and property key; arrays and Map/Set collections use separate property, entry, membership, and iteration sources. The Proxy is the access layer, not the dependency model.
- Derived computations flush first, renderer effects second, and normal effects third. Renderer effects stay synchronous; ordinary `$effect` callbacks retain Vynn's microtask timing.
- `batch`, `transaction`, and `untrack` are shared graph operations.

## Async resources and ownership

- `$state` and `$computed` accept synchronous values or PromiseLike results. Computed getters always execute eagerly; there is no lazy-computed option.
- A computed getter is a derivation, not an Owner scope. It executes without an active Owner and must not create reactive primitives. Create `$state`, `$store`, and other `$computed` values independently, then read them from the getter. Computations created while an Owner is active are still disposed with that Owner, but the Owner is not exposed during getter execution.
- Signal-accepting computed getters, async state initializers, and async store initializers receive an `AbortSignal`. A new computed run aborts the previous signal; state writes and owner disposal abort an in-flight initializer. Stale Promise settlements are ignored even when a callback does not cooperate with cancellation. State and computed share the controller-slot and Promise-settlement helpers in `async/resource.ts`.
- Effects return a disposer and may return cleanup callbacks. Effects and computed subscriptions are disposed with their Vynn owner.
- Pending reads throw `PendingReadError`, which extends Vynn's shared `NotReadyError`. This lets existing `Await`, conditional rendering, deferred SSR nodes, and streaming SSR understand pending state.
- Pending reads register with the active `Await` boundary through the async-boundary context. Rejected computed/state reads are routed through the owning `Catch` boundary when they occur inside an effect.
- Async resource IDs and serialized values belong to a request-local runtime registry, not the reactive value. Owner-created async resources reserve their render identity in their creation scope. Owner-independent async computed and state values reserve an identity the first time they are read during a render; the mapping is stored per render root so a module-level singleton never retains one SSR request's ID for another. SSR serializes a resolved value when it is consumed, while hydration can replace an already-running owner-independent resource with the server snapshot. A module-level resource is still one shared singleton and must not hold request-specific data; create user-, session-, or request-scoped resources inside the request/render scope.

## Async tracking boundary

Dependency collection is synchronous by default. When the runtime exposes the native `AsyncContext.Variable` API, the graph uses it to carry a versioned computation context across async continuations, so reads after `await` are tracked without a shared global. In runtimes without that API, reads first performed after `await` remain untracked.

The TC39 Async Context proposal is still Stage 2, and web-platform propagation is a separate part of the work. Vynn therefore detects the API at runtime and does not assume that every browser provides it. Capturing every active async computation in a global variable would cross-contaminate concurrent work, so that fallback is deliberately not used.

Capture reactive inputs before suspending:

```ts
const user = $computed(async (signal) => {
  const id = userId.value;
  const response = await fetchUser(id, { signal });
  return response;
});
```

This does not subscribe to `userId`:

```ts
const user = $computed(async () => {
  const response = await fetchUser();
  return responseFor(userId.value);
});
```

Regular generator callbacks can opt into resumable dependency tracking without compiler transformations or a runtime async-context implementation. Vynn awaits each yielded value and resumes every step inside the same versioned reactive execution. This is supported by `$computed`, async `$state` and `$store` initializers, and `$effect`. A generator's final return value becomes the computed/state/store value; for `$effect`, a returned cleanup function is used as the effect cleanup.

Use a regular generator and yield asynchronous work:

```ts
const count = $computed(function* () {
  yield sleep(100);
  return baseCount.value;
});
```

Reads after each yield are tracked. Stale or disposed runs are closed and cannot publish results. Async generators are not supported. Do not use `await` inside these generators: Vynn can only restore tracking at the explicit `yield` boundaries it controls. `$renderEffect` remains synchronous.

## Validation notes

- The graph's focused tests cover multiple observers, duplicate reads, dynamic dependency switching, disposal, nested batches, untracking, scheduler priority, self-invalidation, and compatibility with the existing Source/Computation contract.
- The core suite includes regression coverage for deep object and collection stores, async resource cancellation, owner disposal, generator resumption, pending-state notifications, and computed/state hydration.
- The linked graph and store source bookkeeping still need dedicated post-rewrite runtime benchmark comparison. The benchmark suite remains separate from routine CI to avoid noisy timing gates.
- Reads first performed after `await` are supported only in runtimes that expose native `AsyncContext.Variable`; other runtimes retain synchronous-only dependency tracking.
- Cancellation is cooperative. A getter should pass the supplied signal to `fetch` or another cancellable operation; version checks still prevent stale results from being committed.

## Runtime ownership

Owner instances provide lifecycle and component identity. The async runtime independently allocates resource slots and stores SSR values for hydration. No legacy Owner-ID resource reservations or identity transactions are used.
