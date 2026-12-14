# Unified reactive graph

This directory contains the single reactive implementation exported by `vynn-core` and used by the core renderer. Synchronous and asynchronous primitives share one dependency graph, scheduler, and resource runtime.

## Runtime

- One dependency graph handles synchronous and asynchronous computations.
- `$state` and `$computed` accept synchronous values or PromiseLike results. Computed getters always execute eagerly; there is no lazy-computed option.
- A computed getter is a derivation, not an Owner scope. It executes without an active Owner and must not create reactive primitives. Create `$state`, `$store`, and other `$computed` values independently, then read them from the getter. Computations created while an Owner is active are still disposed with that Owner, but the Owner is not exposed during getter execution.
- Signal-accepting computed getters, async state initializers, and async store initializers receive an `AbortSignal`. A new computed run aborts the previous signal; state writes and owner disposal abort an in-flight initializer. Stale Promise settlements are ignored even when a callback does not cooperate with cancellation. State and computed share the controller-slot and Promise-settlement helpers in `async/resource.ts`, keeping cancellation and stale-run checks consistent.
- Derived computations flush first, renderer effects second, and normal effects third. Renderer effects stay synchronous; ordinary `$effect` callbacks retain Vynn's microtask timing.
- Reactive computations are lifecycle nodes: the dependency-graph node is also its Owner node. Ownerless computations do not allocate a detached wrapper Owner, and parent scopes store the computation itself as the disposable entry rather than a second handle.
- Execution context remains scoped as before: computed getters are ownerless derivations, while effects and async state initializers use the Owner captured at creation. Async cancellation is attached directly to the computation node.
- Effects return a disposer and may return cleanup callbacks. Effects and computed subscriptions are disposed with their Vynn owner.
- Pending reads throw `PendingReadError`, which extends Vynn's shared `NotReadyError`. This lets existing `Await`, conditional rendering, deferred SSR nodes, and streaming SSR understand the new graph's pending state.
- Pending reads register with the active `Await` boundary through the small async-boundary context. Rejected computed/state reads are routed through the owning `Catch` boundary when they occur inside an effect.
- Async resource IDs and serialized values belong to a request-local runtime registry, not the reactive value. Owner-created async resources reserve their render identity in their creation scope. Owner-independent async computed and state values reserve an identity the first time they are read during a render; the mapping is stored per render root so a module-level singleton never retains one SSR request's ID for another. SSR serializes a resolved value when it is consumed, while hydration can replace an already-running owner-independent resource with the server snapshot. A module-level resource is still one shared singleton and must not hold request-specific data; create user-, session-, or request-scoped resources inside the request/render scope.
- `$store` supports deep object/array/Map/Set reactivity, keyed WeakMap/WeakSet reactivity, raw/proxy identity in array searches, ref unwrapping on object properties, and in-place reconciliation for object initializers. Async root initializers must resolve to a plain object; nested arrays and collections are supported.
- `batch`, `transaction`, and `untrack` are shared graph operations.

## Async tracking boundary

Dependency collection is synchronous. Reads first performed after an ordinary `await` are not tracked, and Vynn does not probe for or depend on a platform async-context API. This keeps execution context explicit and avoids relying on a proposal that is not consistently available across supported runtimes.

Generator callbacks provide resumable async tracking without ambient async-context propagation. Vynn awaits each yielded value and resumes every generator step inside the same versioned reactive execution, restoring dependency collection and the captured Owner for that step.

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

Regular generator callbacks can opt into resumable dependency tracking without
compiler transformations or a runtime async-context implementation. Vynn awaits
each yielded value and resumes every step inside the same versioned reactive
execution. This is supported by `$computed`, async `$state` and `$store`
initializers, and `$effect`. A generator's final return value becomes the
computed/state/store value; for `$effect`, a returned cleanup function is used
as the effect cleanup.

Use a regular generator and yield asynchronous work:

```ts
const count = $computed(function* () {
  yield sleep(100);
  return baseCount.value;
});
```

Reads after each yield are tracked. Stale or disposed runs are closed and cannot
publish results. Async generators are not supported. Do not use `await` inside
these generators: Vynn can only restore tracking at the explicit `yield`
boundaries it controls. `$renderEffect` remains synchronous.

## Remaining validation and limitations

- Reads first performed after ordinary `await` are not tracked. Use generator callbacks and `yield` when dependencies must be collected after asynchronous work.
- Cancellation is cooperative. A getter must pass the supplied signal to `fetch` or another cancellable operation; version checks still prevent stale results from being committed.
- SSR and streaming use the existing Vynn pending-node pipeline through the shared suspension error. Async state/computed values participate in SSR serialization and hydration, but the complete request/hydration matrix still needs browser and server integration tests.
- The scheduler has derived/render/effect priority, but it has not yet been benchmarked against every renderer lifecycle and nested batch scenario.
- The new runtime registry and resource-slot model have not yet been validated with browser hydration, streaming SSR, TypeScript, or the full Vitest suite. Do not treat the refactor as production-validated until those checks pass.
- The graph tests are in `../../tests/reactivity-graph.test.ts`; runtime indexing and hydration tests are in `../../tests/runtime-async-resources.test.ts`. Run them with `pnpm --filter vynn test tests/reactivity-graph.test.ts tests/runtime-async-resources.test.ts`.

## Runtime ownership

Owner instances provide lifecycle and component identity. The async runtime independently allocates resource slots and stores SSR values for hydration. No legacy Owner-ID resource reservations or identity transactions are used.
