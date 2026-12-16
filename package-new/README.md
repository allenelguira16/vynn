# Vynn rewrite workspace

This directory is the clean implementation of Vynn's next package architecture.

It is intentionally separate from the existing `packages/` tree. The existing implementation remains the behavioral reference, but the new packages have independent source trees, manifests, exports, and build boundaries. The legacy compiler and Vite plugin are not patched to support the rewrite.

**Reference baseline:** `master` at `53cf5c3982550b3810c053f56d8f7b8571f85f03`.

## Package layout

```text
package-new/
├── reactivity/  # @vynn/reactivity
├── render/      # @vynn/render
├── client/      # @vynn/client
├── server/      # @vynn/server
├── compiler/    # @vynn/compiler
├── vite/        # @vynn/vite
├── router/      # @vynn/router
└── vynn/        # vynn (temporary workspace name: vynn-rewrite)
```

## Workspace coexistence

The existing `packages/vynn-core` still owns the workspace name `vynn`. To keep both implementations installable in one pnpm workspace during this rewrite, the new framework package temporarily uses the private workspace name `vynn-rewrite`. Its target published package identity and consumer import remain `vynn`; the manifest name will switch at cutover when the old package is retired or renamed.

## Consumer import contract

The primary framework API comes from `vynn`:

```ts
import {
  $state,
  $store,
  $computed,
  $effect,
  onMount,
  onDestroy,
  createContext,
  useContext,
  Await,
  Catch,
  lazy,
  Portal,
  registerResourceCodec,
} from "vynn";
```

The consumer chooses the platform renderer explicitly:

```ts
import { renderToDom, hydrateToDom } from "@vynn/client";
import { renderToServer } from "@vynn/server";
```

Compiler-generated rendering code imports low-level primitives from `@vynn/render`. It is not an umbrella export from `vynn`.

`@vynn/reactivity` is a real package dependency, but it is not an ordinary consumer import path. The normal public reactivity API is exposed by `vynn`.

There are no Solid-specific public `For`, `Show`, `Switch`, or `Match` components in this design.

## Package ownership

| Package | Owns |
|---|---|
| `@vynn/reactivity` | Reactive graph, state/store/computed/effect, the single Owner system, lifecycle registration, cleanup, and low-level owner-scoped context storage |
| `@vynn/render` | Renderer-neutral compiler/runtime primitives and shared rendering algorithms |
| `@vynn/client` | Browser DOM operations, `renderToDom`, `hydrateToDom`, hydration, browser events, and client-specific rendering |
| `@vynn/server` | SSR, `renderToServer`, server-side node representation, serialization, and streaming |
| `vynn` | Main consumer API, public context API, framework components (`Await`, `Catch`, `lazy`, `Portal`), JSX integration, and framework types |

## Dependency direction

The only package dependencies allowed in this rewrite are:

```text
@vynn/reactivity
       ↑
       │
  @vynn/render
       ↑
       ├───────────────┐
       │               │
 @vynn/client     @vynn/server

       @vynn/reactivity
              ↑
              │
            vynn
              ↑
              │
         @vynn/render
```

In package-manifest terms:

- `@vynn/reactivity`: no Vynn package dependencies.
- `@vynn/render`: depends on `@vynn/reactivity`.
- `@vynn/client`: depends on `@vynn/reactivity` and `@vynn/render`.
- `@vynn/server`: depends on `@vynn/reactivity` and `@vynn/render`.
- `vynn`: depends on `@vynn/reactivity` and `@vynn/render`, never on the client or server package.

The client and server packages must never import `vynn`. The framework package must not import either platform renderer. No package may create a second Owner implementation.

The HTML document component is static, but participates differently in CSR and SSR, following Solid's application integration. In CSR, the Vite/framework integration renders `_document.tsx` without app children into a static HTML shell during development or the production build. The browser entry imports only `App` and calls `renderToDom(() => App({ url }), document.body)`. In SSR, the server entry renders `Document({ children: () => App({ url }) })` through generic `renderToServer()`, producing the complete document. The browser imports both components and calls `hydrateToDom(() => Document({ children: () => App({ url }) }), document)` to hydrate the same full document tree. Document hydration preserves the doctype and static head descendants; the client mount API still rejects `Document` targets.

Every package must resolve to the same `@vynn/reactivity` runtime instance. Build configuration must preserve this singleton rather than bundling duplicate copies into downstream packages.

## Architectural invariants

1. **One Owner system.** Owner creation, execution, parent/child tracking, cleanup, and lifecycle registration belong to `@vynn/reactivity`.
2. **Lifecycle registration is not mount detection.** `onMount` registers with reactivity; the client renderer notifies the lifecycle system after successful mounting. SSR never runs mount callbacks.
3. **Renderer-neutral render package.** `@vynn/render` cannot reference browser globals/types or server-only node/serialization types.
4. **Framework APIs stay in `vynn`.** Public context and framework component APIs are not moved into client/server packages.
5. **No renderer umbrella exports.** `vynn` does not re-export `@vynn/render`, `@vynn/client`, or `@vynn/server`. Consumers import those packages directly where needed.
6. **Compiler imports are explicit.** Compiler-generated primitive imports target `@vynn/render`.
7. **No behavior copied by default.** Existing `master` code is consulted to preserve required behavior, not treated as the implementation template.

## Remaining implementation work

The shared renderer-neutral package is now implemented through its first compiler-compatible milestone. The active host contract, Owner-context registration, request-local resource scopes, range reconciliation, keyed/positional lists, conditionals, insertion, attributes, spread bindings, templates, and event wrappers live in `package-new/render/`.

The remaining package work is platform/framework integration:

- `@vynn/client`: root/lazy hydration completion scheduling, local and global after-hydration barriers, cursor rollback for suspended render attempts, and detailed mismatch diagnostics. Static DOM reconciliation, falsy/tagged/custom-codec `$AD` values, raw-HTML and empty-text markers, nested per-instance lazy-range claims, and full-Document SSR hydration are implemented. Remaining parity work is compiler-generated JSX hydration-scope ranges and their scope-aware scheduling. CSR mounting remains application-root-only.
- `@vynn/server`: remaining SSR parity work. Owner-scoped request context, middleware composition, compiled server-function RPC, graph-aware resource snapshots, async-boundary fallbacks, Catch error fallback patches, module collection, and HTML RCDATA/title serialization are implemented. Document composition uses ordinary `renderToServer()`, without extra document APIs.
- `vynn`: remaining compiler/framework integration. Consumer reactivity and server-function APIs, Owner-scoped context, `Await`, `Catch`, `lazy`, and `Portal` are implemented.
- Compiler cutover: update the compiler's runtime import source from the legacy `vynn/render` entry to `@vynn/render` when the new package set is ready to replace the old implementation. The existing compiler and `packages/` tree remain untouched during this package rewrite.

The client package has verified CSR, hydration, resource snapshot seeding, nested lazy-range claims, and browser server-function transport. The server package has string and streaming SSR, resource snapshots, RCDATA handling, request context, middleware composition, and compiled server-function RPC handling. The framework package exposes reactivity, context, `Await`, `Catch`, `lazy`, `Portal`, and consumer-facing server-function APIs. All package manifests remain private until cutover.

## Implementation status

- `@vynn/reactivity`: standalone implementation, build, strict type-check, 63 tests, and package-scoped CI passing.
- `@vynn/render`: first compiler-compatible implementation, build, strict type-check, 33 tests, and package-scoped CI passing.
- `@vynn/client`: CSR host, app-only mounting, application-root and full-Document SSR hydration, doctype preservation, opaque static head preservation, slot-aware hydration, static DOM reconciliation, resource snapshot seeding, empty-text/raw-HTML handling, async-boundary fallback handling, unresolved lazy-range preservation, local/global completion barriers, cursor rollback on suspended render attempts, and location-aware mismatch diagnostics; package CI covers the client build, strict type-check, and jsdom tests.
- `@vynn/server`: generic `renderToServer()` supports document-shell rendering and full SSR document composition. It also provides streaming SSR, Catch fallback patches, request context, middleware composition, compiled server-function RPC, request validation, safe error payloads, HTML serialization, module collection, and graph-aware resource snapshots.
- `vynn`: public reactivity and resource-codec APIs, `registerServerFunctionCodec`, `ServerFunctionError`, `invokeServerFunction`, Owner-scoped `createContext`/`useContext`, `Await`, `Catch`, `lazy`, and `Portal`.
- Existing packages remain unchanged. Nothing has been merged.


## Resource snapshot transport milestone

Async resource snapshots now share one tagged codec in `@vynn/reactivity`. The server preserves ordinary JSON trees in native shape and uses a graph-aware tagged format for built-ins, cycles, repeated references, and registered application codecs. The client decodes entries before resource seeding and preserves consume-on-read deletion from window.$AD. Unsupported values are omitted so hydration can initialize them locally.
