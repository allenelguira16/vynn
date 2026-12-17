# Async resource runtime contract

This contract connects async reactive primitives to rendering and hydration without making `@vynn/reactivity` depend on a DOM, server, serializer, or framework component package.

## Ownership

| Responsibility | Package |
|---|---|
| Resource lifecycle, pending state, cancellation, stale-run protection, generator resumption | `@vynn/reactivity` |
| Stable render-owner identity and nested resource scopes | `@vynn/render` |
| Browser hydration payload acquisition and value decoding | `@vynn/client` |
| Request-local SSR value collection and serialization | `@vynn/server` |
| Public `Await` semantics and application-facing async boundaries | `vynn` |

`@vynn/reactivity` owns the reactive resource itself. The platform adapter owns how a resource value is transported between server rendering and client hydration.

## Runtime model

Each server request or client hydration root receives an independent resource runtime. The runtime is an explicit object supplied by the platform integration; the reactive package does not create request-global registries.

Conceptual adapter:

```ts
type ResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

type ResourceRuntimeAdapter = {
  mode: "server" | "client" | "none";

  // Client: reads and decodes a value from the hydration payload.
  read(id: string): ResourceValue;

  // Server: serializes and records a resolved value for the current request.
  write(id: string, value: unknown): void;

  // Optional platform-provided execution probe for eager derived resources
  // that need to collect dependencies without repeating asynchronous work.
  probe?<T>(callback: () => T): T;
};
```

The methods are invoked by `@vynn/reactivity`; implementations and codecs stay in platform packages. `mode: "none"` supports ordinary client rendering without a hydration payload.

The exact exported TypeScript shape can change during implementation, but these ownership rules cannot.

## Stable identity

1. `@vynn/render` assigns an opaque, deterministic identity prefix to each render Owner.
2. When component setup or a render computation executes, `@vynn/render` enters a resource scope using that prefix.
3. `@vynn/reactivity` allocates resource IDs from the current scope. Each resource consumes a local slot.
4. A resource initializer gets a child resource scope rooted at its own ID. Nested resources created during initialization use that scope.
5. Generator-based async execution re-enters the captured scope on every resumed step. Ordinary `await` does not inherit ambient scope.
6. Resources created outside a render scope have no transport ID until first consumed inside a render scope.
7. Owner-independent singleton resources are mapped to IDs in the current runtime, not stored on the shared reactive object. The same singleton can therefore receive a different request-local ID in separate renders.

The resource ID allocator must not add hydration fields, counters, or render identity metadata to the public Owner object. Render identity metadata belongs in a `WeakMap` owned by `@vynn/render`; per-runtime resource mappings belong to the resource runtime.

## Hydration and serialization

- On the server, resolved async state/computed values are written through the server adapter. The adapter serializes values and returns the collected payload to the server renderer.
- On the client, the hydration adapter exposes the payload and decodes entries when the reactive package requests them.
- A present value is distinct from an absent value. Falsy values such as `0`, `false`, `""`, and `null` must hydrate correctly.
- Decoding consumes the corresponding entry so unused values can be detected after hydration.
- Serialization must not run for ordinary non-SSR client rendering.
- A resource without an ID or active runtime still works as a normal async reactive value; it simply does not participate in SSR transport.
- Hydration identity and serialization failures must not corrupt the reactive graph or leave a resource permanently marked pending.

## Error and pending boundaries

- Pending reads continue to throw the platform-neutral `PendingReadError` from `@vynn/reactivity`.
- The public `Await` component in `vynn` handles pending values and fallback semantics.
- Render primitives may inspect/catch pending reads while resolving dynamic children, but they do not own the public `Await` component.
- Effect and lifecycle failures route through the internal Owner error-handler hook. `Catch` installs the handler; the reactive package does not import it.

## Isolation rules

- No module-level current request payload.
- No request-specific resource ID stored on a module-level state/computed object.
- No DOM, `window`, `document`, server response, or serializer imports in `@vynn/reactivity`.
- No dependency from client/server/render to `vynn`.
- No duplicate Owner or resource lifecycle implementation in any renderer.
- The active resource runtime and resource scope are synchronous execution scopes. Generator runners explicitly re-enter them after each yield; async context propagation is not required.

## Implementation order

1. Implement the resource runtime and injectable adapter surface in `@vynn/reactivity`.
2. Add render-owner identity metadata and scope entry/runner in `@vynn/render`.
3. Integrate server collection/serialization in `@vynn/server`.
4. Integrate hydration payload reading/decoding in `@vynn/client`.
5. Connect framework `Await` and server-function serialization through `vynn` without reversing package dependencies.
6. Add cross-package SSR/hydration tests for owner-created resources, owner-independent singletons, nested resources, generator yields, and falsy values.

This contract intentionally does not specify a serializer format. The platform packages own that format and may evolve it independently of the reactive graph.
