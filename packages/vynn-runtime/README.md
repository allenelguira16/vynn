# @vynn/runtime

Shared framework runtime services built on top of `@vynn/reactivity`.

This initial extraction owns Owner-scoped framework context, computed/context
scope bridges, async and error boundaries, and lifecycle hooks. Context values
are stored in a runtime-owned WeakMap keyed by Owner, so provider data no longer
needs to be part of the reactive graph's Owner state.

Renderer-bound components and DOM/SSR implementations remain in the
compatibility package until their shared rendering contracts can be separated.
The runtime package must not import the client renderer or server renderer.
