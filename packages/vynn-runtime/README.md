# @vynn/runtime

Shared framework runtime services built on top of `@vynn/reactivity`.

The package currently owns:

- Owner-scoped framework context stored in a runtime-owned WeakMap sidecar.
- The `createContext` Provider/consumer implementation and computed/context scope bridges.
- Shared render-slot metadata, Owner-aware accessors, and memoized JSX children lifecycle.
- Async and error-boundary state, async resource registration, and lifecycle hooks.
- Temporary Owner scopes and the runtime environment resolver.

The render-slot implementation is exposed through the internal
`@vynn/runtime/internal/render-slot` subpath for the compatibility renderer.
The public `vynn` package keeps its existing source paths and JSX-specific
types while delegating the implementation to this package.

Renderer-bound components such as `Await`, `Catch`, `lazy`, and `Portal`,
along with DOM hydration and SSR rendering, remain in the compatibility package
until their shared rendering contracts can be separated. The runtime package
must not import the client renderer or server renderer, and its TypeScript build
does not require DOM library declarations.
