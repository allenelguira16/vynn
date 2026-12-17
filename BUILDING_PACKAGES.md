# Building Vynn packages

Each package owns its Rolldown configuration, external dependencies, JavaScript
output layout, and declaration entry points. Package builds are independent and
compose through workspace dependencies.

## Build commands

Build the workspace:

```sh
pnpm build
```

Build individual packages:

```sh
pnpm --filter @vynn/reactivity build
pnpm --filter @vynn/render build
pnpm --filter vynn build
pnpm --filter @vynn/client build
pnpm --filter @vynn/server build
pnpm --filter @vynn/server-function build
pnpm --filter @vynn/router build
pnpm --filter @vynn/compiler build
pnpm --filter @vynn/vite build
```

Each package with a build config runs its local `rolldown.config.ts`. JavaScript
and declarations are generated from that package's own entrypoints using
Rolldown and `rolldown-plugin-dts`. Type checking is a separate
`pnpm check` step.

## Package ownership

| Package | Responsibility |
| --- | --- |
| `@vynn/reactivity` | Reactive graph, state, effects, stores, async primitives, and Owner lifecycle |
| `@vynn/render` | Compiler runtime helpers, DOM/SSR node resolution, templates, and render ranges |
| `vynn` | Consumer-facing components, context, JSX types/runtime, and framework API |
| `@vynn/client` | Browser rendering and hydration |
| `@vynn/server` | SSR, request context, middleware, and Node adapters |
| `@vynn/server-function` | Client RPC references, transport protocol, serialization, errors, and server handler |
| `@vynn/router` | Routing and navigation |
| `@vynn/compiler` | Compiler and server-function transforms |
| `@vynn/vite` | Vite integration |

The compiler emits renderer imports from `@vynn/render`. Browser and server
entrypoints are imported from `@vynn/client` and `@vynn/server`; server-function
RPC support lives in the independent `@vynn/server-function` package. These
packages consume the shared renderer and reactivity packages. The `vynn`
package does not own duplicate renderer, client, server, or reactive
implementations. The foundational packages do not depend on the `vynn` facade.
`@vynn/router` is an add-on that depends on the public framework API, while
`@vynn/vite` is the top-level build integration and may compose the framework
and its platform packages.

## Client and server compilation

Runtime packages replace `import.meta.env.SSR` with the appropriate target
value. Client builds define it as `false`; server builds define it as
`true`. Development builds additionally define `import.meta.env.DEV`.
