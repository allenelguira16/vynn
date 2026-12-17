# @vynn/client

Browser-side runtime for Vynn applications.

`@vynn/client` provides `renderToDOM` and `hydrateToDOM`, plus the client
runtime for generated server-function references. It builds separately from
the shared `vynn` runtime and uses `@vynn/reactivity` for lifecycle ownership.
