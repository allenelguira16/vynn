# vynn

The consumer-facing framework package for the package rewrite.

The published package identity remains `vynn`. Its workspace name is temporarily `vynn-rewrite` so it can coexist with the legacy package until cutover.

## Public API

Applications import reactive and framework APIs from `vynn`:

```ts
import {
  $state,
  $store,
  $computed,
  $effect,
  onMount,
  onDestroy,
  createContext,
  Await,
  Catch,
  lazy,
  Portal,
  type State,
  registerResourceCodec,
  registerServerFunctionCodec,
  ServerFunctionError,
  invokeServerFunction,
} from "vynn";
```

Platform renderers remain explicit imports:

```ts
import { renderToDom, hydrateToDom } from "@vynn/client";
import { renderToServer } from "@vynn/server";
```

Compiler-generated primitives import from `@vynn/render`. The framework package does not re-export `@vynn/render`, `@vynn/client`, or `@vynn/server`.

## Context

`createContext` returns a Provider and its matching consumer hook:

```tsx
const [NameProvider, useNameContext] = createContext<State<string>>();

function LazyImport() {
  const name = $state("test");
  return (
    <NameProvider value={name}>
      <Children />
    </NameProvider>
  );
}

function Children() {
  const name = useNameContext();
  return <span>{name.value}</span>;
}
```

## Implemented framework features

- Public reactivity exports are direct re-exports from the singleton `@vynn/reactivity` package.
- `registerResourceCodec({ tag, test, serialize, deserialize })` registers application-defined resource value types for SSR/hydration. Register matching codecs during both server and client startup before rendering/hydrating.
- `registerServerFunctionCodec({ tag, test, serialize, deserialize })` registers application-defined values for the server-function RPC wire format; register matching codecs in client and server startup code.
- `ServerFunctionError` provides structured errors that can safely cross the RPC boundary. `invokeServerFunction(reference, args, { signal })` invokes generated server references with optional cancellation.
- `createContext<Value>()` returns a `[Provider, useValue]` tuple. The hook reads the nearest value from the shared Owner tree and throws when called outside its Provider. Provider scopes nest and dispose with their parent Owner.
- `Await` captures pending resource reads and delegates fallback insertion/replacement to the platform async-boundary host. By default the fallback is initial-only; `suspense: true` keeps a client boundary active so later pending reads show the fallback again while the resolved subtree is parked.
- `Catch` captures synchronous child failures and errors reported from descendant Owners. Its fallback receives `(error, reset)`; reset creates a fresh child Owner and retries the children. It also passes a fallback renderer to nested async boundaries so streamed SSR failures can patch the Catch fallback. Errors from the fallback itself bubble to an outer boundary.
- `lazy(loader, namedExport?, moduleId?)` shares a module-loading promise across instances, supports default and named component exports, registers module IDs during SSR, emits a stable marker range for each structural instance, and exposes an internal preload capability for router integration. The client claims each range independently, including nested and repeated instances.
- `Portal` renders children into a render element from the active host, emits stable SSR markers, reuses the range during hydration, and cleans up only its content and markers on unmount.

## Current limitations

- Native `await` continuations do not implicitly retain Owner context. Async server functions should capture `getRequestContext()` before the first `await` and pass that reference explicitly.
- Full lazy metadata restoration and the remaining legacy hydration scheduling are still client hydration work; per-instance and nested lazy DOM range claims are implemented.
- Compiler cutover to `@vynn/render` is intentionally deferred until the package set is ready.

This package uses `@vynn/reactivity` and `@vynn/render`; it must never depend on either platform renderer.
