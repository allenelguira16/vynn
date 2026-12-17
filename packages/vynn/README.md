# Vynn

The shared runtime package for Vynn applications.

Vynn exposes components, context, JSX types/runtime, shared renderer helpers,
and framework primitives. Browser and server integrations are published
separately:

- `@vynn/reactivity`: reactive graph and lifecycle runtime.
- `@vynn/client`: browser rendering and hydration.
- `@vynn/server`: SSR, request context, middleware, and Node adapters.
- `@vynn/server-function`: client RPC references, server handlers, serialization, and errors.
- `@vynn/render`: low-level helpers used by compiler-generated output.

The Vite integration is provided by the separate Vynn Vite plugin package.
