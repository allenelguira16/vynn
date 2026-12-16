# @vynn/reactivity

The renderer-independent reactive foundation for Vynn.

## Implemented in this first slice

- A single reactive computation graph with derived, render-effect, and normal-effect scheduling.
- One Owner tree. Computations are Owner nodes themselves, not wrapped in a second lifecycle Owner.
- Synchronous and Promise-based `$state` / `$computed` refs with AbortSignal cancellation, stale-run guards, pending reads, rejection recovery, and generator-based resumable tracking.
- Deep reactive plain-object, array, Map, Set, WeakMap, and WeakSet `$store` proxies, including async root initializers and object-property ref unwrapping.
- `$effect`, `$renderEffect`, `batch`, `transaction`, `untrack`, `isPending`, and `resolve`.
- `onMount` registration and `onDestroy` cleanup, including per-component mount callback extraction for transparent compiler component wrappers.
- Low-level Owner context storage for the framework layer.
- A request-local resource runtime adapter with render-provided stable scopes, nested resource ID allocation, and client-read/server-write transport hooks.
- An internal Owner error-handler hook so framework `Catch` boundaries can receive effect, cleanup, mount, and render-reported errors without making the reactive package depend on framework components.

## Platform boundary

No DOM or hydration implementation, HTTP transport, or framework boundary components live here. The package owns the shared tagged serializers and codec registries used by hydration snapshots and server-function RPC, while `@vynn/client` and `@vynn/server` own when those values cross the network. The client renderer must call the internal `flushOwnerMounts(owner)` hook after successful mounting; the server renderer must not call it. Framework `Catch` boundaries can install an Owner error handler through the internal API. Renderers and shared render primitives can use `reportOwnerError(owner, error)` for errors raised outside reactive computations.

## Resource snapshot codec

The internal graph-aware codec is implemented here because both platform packages need the same wire contract. The renderer/server/client layers own when resource values are read, written, and consumed; they do not implement a second serializer. Application-defined codecs are registered through the public `vynn.registerResourceCodec` API and stored in this shared runtime.


## Internal resource snapshot codec

The internal resource snapshot codec preserves ordinary JSON trees in their compact form. Tagged values preserve repeated references and cycles across arrays, plain objects, Maps, Sets, and Error causes. Built-in support includes `undefined`, non-finite numbers, negative zero, BigInt, sparse arrays, Date, URL, URLSearchParams, RegExp, Map, Set, Error causes, ArrayBuffer, DataView, and standard typed arrays.

Application-defined class instances can use `registerResourceCodec({ tag, test, serialize, deserialize })`. Register the same stable codec tag and implementation in both server and client startup code. Functions, symbols, accessor properties, unsupported class instances, and SharedArrayBuffer-backed views remain unsupported. A custom codec must not serialize a direct reference back to its own value; references to containing objects are supported.
