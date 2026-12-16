# @vynn/render

Renderer-neutral compiler runtime and shared rendering algorithms for Vynn.

## Implemented

- Opaque render-node types and a typed `RenderHost` contract. No DOM or SSR node types are imported.
- Owner-context host installation and per-Owner resource-scope metadata. No module-global current host or request state.
- Transparent `$cmpnt` invocation with component-local mount callback handoff.
- `$nodes` managed output ranges with pending-read retention and inclusive range cleanup.
- `$insert` for dynamic/static children, compiler slot anchors, explicit cleanup, and optional range Owner creation.
- `$if` branch ownership, logical short-circuit values, pending-condition retention, and optional `keepAlive` branch parking.
- `$for` positional/keyed reconciliation, duplicate-key handling, reactive item/index cells, stable-row support, and the compiler's seven-argument call contract.
- `$forItemProps` live proxy for direct component callbacks.
- `$attr` normalization/security for names, URLs, classes, styles, boolean attributes, properties, and raw HTML.
- `$spread` prop diffing, accessor values, stable event listeners, refs, and Owner cleanup.
- `$text`, template traversal/factory wrappers, `$on`, `$scope`, and `$cache`.

## Public package surface

The package root exports compiler-facing helpers. The internal subpath exposes host installation and implementation utilities to the platform packages.

```ts
import { $nodes, $insert, $attr, $spread, $if, $for } from "@vynn/render";
import { withRenderHost } from "@vynn/render/internal";
```

The primary application API remains in `vynn`. No Solid-specific public `For`, `Show`, `Switch`, or `Match` components are exported here.

## Package boundary

The only Vynn runtime dependency is `@vynn/reactivity`. `@vynn/render` must never import `@vynn/client`, `@vynn/server`, or `vynn`. Platform-specific operations are supplied by a `RenderHost` implementation.

## Verification

The package-scoped CI currently runs build, strict TypeScript checking, and Vitest for both `@vynn/reactivity` and `@vynn/render`. The latest verified baseline is 45 reactivity tests and 33 render tests passing. Client/server host integration and hydration/SSR parity are not included yet.