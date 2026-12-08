# Unified reactive graph

This directory contains the single reactive implementation exported by `vynn-core` and used by the core renderer. Synchronous and asynchronous primitives share one dependency graph, scheduler, and resource runtime.

## Runtime

- One dependency graph handles synchronous and asynchronous computations.
- `$state` accepts synchronous values or PromiseLike results. `$computed` also accepts AsyncIterable results: its first yield resolves the initial pending read, later yields update the computed value, and completion preserves the last yield. Computed getters always execute eagerly; there is no lazy-computed option.
- Reactive computations participate directly in the Owner lifecycle. Computed nodes, asynchronous state initializers, and effects are attached as computation children of their creating Owner without consuming hydration identity slots. Vynn keeps ordinary child Owners and computation Owners in one intrusive sibling chain: ordinary children are prepended and computation nodes appended, so ordinary child scopes are disposed first and computations follow in creation order without a second set of sibling pointers. This preserves existing resource teardown ordering while allowing the graph node itself to own its lifecycle. Effect callbacks continue to execute under their creating Owner, preserving Vynn's renderer and keyed-list ownership semantics. A computed getter remains a derivation rather than an active Owner scope: it executes without an active Owner and must not create reactive primitives. Its inherited context is still available through the context-only Owner frame.
- Signal-accepting computed getters, async state initializers, and async store initializers receive an `AbortSignal`. A new computed run aborts the previous signal; state writes and owner disposal abort an in-flight initializer. Stale Promise settlements are ignored even when a callback does not cooperate with cancellation. State and computed share the controller-slot and Promise-settlement helpers in `async/resource.ts`, keeping cancellation and stale-run checks consistent.
- Derived computations flush first, renderer effects second, and normal effects third. Renderer effects stay synchronous; ordinary `$effect` callbacks retain Vynn's microtask timing.
- Effects return a disposer and may return cleanup callbacks. Stopping an effect disposes its computation Owner, including nested child Owners and cleanup registrations. Computed and async-state computations are removed from their parent Owner tree when disposed.
- Pending reads throw `PendingReadError`, which extends Vynn's shared `NotReadyError`. This lets existing `Await`, conditional rendering, deferred SSR nodes, and streaming SSR understand the new graph's pending state.
- Pending reads register with the active `Await` boundary through the small async-boundary context. Rejected computed/state reads are routed through the owning `Catch` boundary when they occur inside an effect.
- Async resource IDs and serialized values belong to a request-local runtime registry, not the reactive value. Owner-created async resources reserve their render identity in their creation scope. Owner-independent async computed and state values reserve an identity the first time they are read during a render; the mapping is stored per render root so a module-level singleton never retains one SSR request's ID for another. SSR serializes a resolved value when it is consumed, while hydration can replace an already-running owner-independent resource with the server snapshot. A module-level resource is still one shared singleton and must not hold request-specific data; create user-, session-, or request-scoped resources inside the request/render scope.
- `$store` supports deep object/array/Map/Set reactivity, keyed WeakMap/WeakSet reactivity, raw/proxy identity in array searches, ref unwrapping on object properties, and in-place reconciliation for object initializers. Async root initializers must resolve to a plain object; nested arrays and collections are supported.
- `batch`, `transaction`, and `untrack` are shared graph operations.

## Atomic actions

Use `action()` with a synchronous or asynchronous generator to stage state
and deep-store writes across asynchronous suspension points:

```ts
const saveProfile = action(function* (name: string) {
  profile.name = name;
  yield saveProfileRequest(name);
  profile.saved = true;
});
```

Writes are visible to reads inside the action, but other code continues to see
committed values until the generator completes. Successful actions publish their
state and store drafts in one batch; a thrown error discards uncommitted drafts.
Yield Promises to suspend and resume the same action context. Plain async
continuations outside the generator are not implicitly part of the action.
Nested actions invoked and yielded by an active action share its transaction.
They must run sequentially: a second nested action cannot start while another is
pending, and a nested action cannot recursively start another nested action.
The parent must yield or await nested action Promises before it completes; otherwise
the parent rejects rather than allowing a child to write into a closed transaction.
A failed nested action restores its savepoint if the parent catches the error.
Synchronous computed reads evaluate against staged inputs without publishing an
intermediate value. Async and streaming computed reads are not supported inside
actions yet. Actions must be launched from an imperative scope, not directly
from a tracked effect or computed execution.

Async generators are supported with an explicit re-entry rule: code after an
internal `await` runs outside the action until the generator reaches a `yield`
and the wrapper resumes its next step in the transaction. Put a bare `yield`
before any writes or reads after an `await` that must use staged state. Async
computed and streaming computed reads are not supported inside actions yet.
Optimistic reads from other concurrent transactions and action cancellation
are not part of this API yet. Writes from separate overlapping actions are
isolated until commit; commits apply only each action's changed keys, with
last-committer-wins behavior when both actions change the same key.

## Optimistic values

`createOptimistic(source)` returns a readonly reactive value and a setter.
The setter is intended to run inside `action()`:

```ts
const [shownName, setShownName] = createOptimistic(() => name.value);

const saveName = action(function* (next: string) {
  setShownName(next);
  yield saveNameRequest(next);
  name.value = next; // authoritative value
});
```

The optimistic value is visible immediately while the action is active.
When the action succeeds, its staged source writes commit and its guess is
removed in the same reactive batch. When it fails, the guess is removed and
the source remains unchanged. A source update from outside the action remains
under the guess and is revealed when the action ends. Concurrent actions have
isolated guesses; the newest live action wins for that value. A successful
newer action supersedes older guesses for the same value.

For deep stores, `createOptimisticStore(source)` returns the reactive store
and an updater. The updater must run inside an action and mutates the same
action-owned object/collection drafts used by regular stores. Object, array,
Map, Set, WeakMap, and WeakSet reads see the newest live optimistic draft;
success commits it with the action's other writes, while failure drops it.

Graph transactions are held open for the action body and for async
derivations invalidated by that action. Derived computations continue to run,
but renderer and normal effects that depend on the affected graph are held
until the action ends and its current async derivations settle. Superseded
computation generations cannot release a newer hold.

This is a scheduling hold, not a full Solid lane engine. It does not preserve a
separate displayed-value channel for arbitrary direct reads, merge related
transactions/lanes, track per-question provenance, rebase stale async answers,
or implement Solid's truth-confirmation and correction rules. Concurrent
action drafts retain Vynn's changed-key merge and last-committer-wins semantics.

## Async tracking boundaries

Dependency collection is synchronous. Reads performed while a computation
callback is executing are tracked; reads first performed later by a native
Promise continuation or after `await` are not implicitly associated with the
original computation. Vynn does not depend on an ambient async-context API.

Capture reactive inputs before suspending:

```ts
const user = $computed(async (signal) => {
  const id = userId.value;
  const response = await fetchUser(id, { signal });
  return response;
});
```

This does not subscribe to `userId`, because the read happens after the
native async continuation resumes:

```ts
const user = $computed(async () => {
  const response = await fetchUser();
  return responseFor(userId.value);
});
```

For portable dependency tracking across asynchronous steps, use a regular
generator and yield the asynchronous work. Vynn resumes each generator step
inside the same versioned reactive execution. This is supported by
`$computed`, async `$state` and `$store` initializers, and `$effect`.
A generator's final return value becomes the computed/state/store value; for
`$effect`, a returned cleanup function becomes the effect cleanup.

```ts
const count = $computed(function* () {
  yield sleep(100);
  return baseCount.value;
});
```

Reads made after each explicit `yield` are tracked because Vynn controls
generator resumption. AsyncIterable computed streams publish each yielded
value, but reads performed inside an async generator after its own native
`await` are not tracked. Capture those inputs before awaiting. A stream's
`yield` publishes a value; it does not provide ambient tracking inside the
async generator's suspended continuation. `$renderEffect` remains synchronous.

## Remaining validation and limitations

- Native Promise continuations and reads first performed after `await` are not tracked; use regular generators for portable asynchronous dependency tracking.
- Cancellation is cooperative. A getter must pass the supplied signal to `fetch` or another cancellable operation; version checks still prevent stale results from being committed.
- SSR and streaming use the existing Vynn pending-node pipeline through the shared suspension error. Async state/computed values participate in SSR serialization and hydration, but the complete request/hydration matrix still needs browser and server integration tests.
- The scheduler has derived/render/effect priority, but it has not yet been benchmarked against every renderer lifecycle and nested batch scenario.
- The new runtime registry and resource-slot model have not yet been validated with browser hydration, streaming SSR, TypeScript, or the full Vitest suite. Do not treat the refactor as production-validated until those checks pass.
- The graph tests are in `../../tests/reactivity-graph.test.ts`; runtime indexing and hydration tests are in `../../tests/runtime-async-resources.test.ts`. Run them with `pnpm --filter vynn test tests/reactivity-graph.test.ts tests/runtime-async-resources.test.ts`.

## Runtime ownership

Owner instances provide lifecycle and component identity. The async runtime independently allocates resource slots and stores SSR values for hydration. No legacy Owner-ID resource reservations or identity transactions are used.
