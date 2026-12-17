# Vynn

The shared runtime package for Vynn applications.

Vynn exposes components, context, JSX types/runtime, shared renderer helpers,
and framework primitives. Browser and server integrations are published
separately:

- `@vynn/reactivity`: reactive graph and lifecycle runtime.
- `@vynn/client`: browser rendering, hydration, and client server-function references.
- `@vynn/server`: SSR, request context, middleware, Node adapters, and server functions.
- `@vynn/render`: low-level helpers used by compiler-generated output.

The Vite integration is provided by the separate Vynn Vite plugin package.
