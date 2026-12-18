# @vynn/server-function

The transport and runtime package for Vynn server functions.

The package is split into explicit environment entry points:

- `@vynn/server-function/client` creates browser-side RPC references and exposes invocation/codec helpers.
- `@vynn/server-function/server` registers implementations and creates a Fetch-compatible RPC handler.
- `@vynn/server-function/serialization` exposes the shared tagged serializer used by RPC payloads and async resource hydration.

The server handler is framework-agnostic. A host runtime can provide a `ServerFunctionContextAdapter` to connect request-scoped data, response headers, and invocation metadata. Vynn's server package exports `serverFunctionContextAdapter` for this integration.

The compiler transform remains in `vynn-compiler`, and Vite middleware/manifest orchestration remains in `vite-plugin-vynn`.
