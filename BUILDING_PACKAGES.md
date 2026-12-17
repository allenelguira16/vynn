# Building Vynn packages

Each package owns its Rolldown configuration, dependency externalization,
JavaScript output layout, and declaration entry points. The package workspace
contains the reactivity, renderer, client/server, framework, router, compiler,
and Vite integration packages.

## Build commands

Build all framework packages in dependency order:

```sh
pnpm build
```

Build one package:

```sh
pnpm --filter @vynn/reactivity build
pnpm --filter @vynn/render build
pnpm --filter @vynn/client build
pnpm --filter @vynn/server build
pnpm --filter vynn build
pnpm --filter @vynn/router build
pnpm --filter @vynn/compiler build
pnpm --filter @vynn/vite build
```

Each package runs its local `rolldown.config.ts`. The JavaScript build and
declaration build are owned by the package manifest and configuration. Type
checking remains a separate `pnpm check` step.

## Package responsibilities

| Package | Responsibility |
| --- | --- |
| `@vynn/reactivity` | Reactive graph, Owner system, state/store/computed/effect primitives, lifecycle, and cleanup. |
| `@vynn/render` | Renderer-neutral DOM-independent operations, templates, insertions, dynamic ranges, and keyed/positional list reconciliation. |
| `@vynn/client` | Browser DOM host, client rendering, hydration, and browser events. |
| `@vynn/server` | Server render host, string/streaming SSR, request context, and serialization. |
| `vynn` | Consumer-facing framework APIs, context, components, JSX integration, and public types. |
| `@vynn/router` | Router runtime and file-route integration. |
| `@vynn/compiler` | Oxc-powered JSX and source transformation. |
| `@vynn/vite` | Vite integration and application/build orchestration. |

## Dependency direction

```text
                  @vynn/reactivity
                         |
                         v
                    @vynn/render
                     /       \
                    v         v
              @vynn/client  @vynn/server
                    \         /
                     v       v
                        vynn
                       /    \
                      v      v
              @vynn/router  @vynn/vite
                                  |
                                  v
                             @vynn/compiler
```

The framework package `vynn` is the consumer-facing API. Compiler-generated
rendering imports use `@vynn/render`; consumers import browser and server
rendering from `@vynn/client` and `@vynn/server` respectively. The client and
server packages must not import `vynn`, and all packages must resolve to one
shared `@vynn/reactivity` runtime instance.

## Client and server compilation

The browser and server renderers are separate packages. Keep platform-specific
globals and node representations out of `@vynn/render`; it owns only the
shared rendering contract and algorithms. The Vite integration selects the
appropriate client/server build and SSR behavior.

## Workspace layout

Package source and build configuration live together:

- `packages/reactivity`
- `packages/render`
- `packages/client`
- `packages/server`
- `packages/vynn`
- `packages/router`
- `packages/compiler`
- `packages/vite`
