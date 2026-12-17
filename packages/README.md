# Vynn rewrite workspace

This directory is the clean implementation of Vynn's next package architecture.

It is intentionally separate from the existing `packages/` tree. The existing implementation remains the behavioral reference, but the new packages have independent source trees, manifests, exports, and build boundaries. The legacy compiler and Vite plugin are not patched to support the rewrite.

**Reference baseline:** `master` at `53cf5c3982550b3810c053f56d8f7b8571f85f03`.

## Package layout

```text
packages/
├── reactivity/  # @vynn/reactivity
├── render/      # @vynn/render
├── client/      # @vynn/client
├── server/      # @vynn/server
├── compiler/    # @vynn/compiler
├── vite/        # @vynn/vite
├── router/      # @vynn/router
└── vynn/        # vynn (temporary workspace name: vynn)
```

## Workspace coexistence

The existing `packages/vynn-core` still owns the workspace name `vynn`. To keep both implementations installable in one pnpm workspace during this rewrite, the new framework package temporarily uses the private workspace name `vynn`. Its target published package identity and consumer import remain `vynn`; the manifest name will switch at cutover when the old package is retired or renamed.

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

## Current integration status

The rewrite is now the active workspace implementation. All eight package
directories live directly under `packages/`; the previous package tree has
been retired. The consumer package is `vynn`, while the platform and
implementation packages use their `@vynn/*` names.

### Renderer and hydration

The legacy renderer flattened server-rendered elements and text into ordered
hydration queues. Templates claimed nodes in render order, so `$for` could
render ordinary rows on the server and let each row template adopt its existing
DOM node. It did not require list-specific SSR markers.

The rewrite uses parent-scoped hydration cursors. The equivalent invariant is
that every dynamic child claims only within its compiler-generated slot. A
keyed or positional `$for` therefore renders ordinary row children during
SSR, then its row templates claim those nodes in order from the enclosing slot
cursor. Client-side range anchors are retained for updates and disposal; the
server does not add a second list-boundary protocol.

### Remaining release and hardening work

- Add and maintain real-browser hydration coverage across supported browsers.
- Verify the final public exports and migration documentation.
- Define and test the supported Node.js, browser, TypeScript, and Vite ranges.
- Complete package ownership, licensing, metadata, and publishing decisions.
## Resource snapshot transport milestone

Async resource snapshots now share one tagged codec in `@vynn/reactivity`. The server preserves ordinary JSON trees in native shape and uses a graph-aware tagged format for built-ins, cycles, repeated references, and registered application codecs. The client decodes entries before resource seeding and preserves consume-on-read deletion from window.$AD. Unsupported values are omitted so hydration can initialize them locally.
