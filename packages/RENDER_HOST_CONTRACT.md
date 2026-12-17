# Render host contract

This document defines the boundary between the renderer-neutral `@vynn/render` package and the platform implementations in `@vynn/client` and `@vynn/server`.

The existing implementation is a behavioral reference only. None of its DOM/SSR-mixed render modules are copied into this package.

## Package dependency rules

```text
@vynn/reactivity
       ↑
  @vynn/render
       ↑
   ┌───┴────┐
   ↑        ↑
@vynn/client @vynn/server

vynn → @vynn/reactivity
vynn → @vynn/render
```

- `@vynn/render` depends only on `@vynn/reactivity`.
- Client and server packages implement the same render-host contract and depend on `@vynn/render` plus `@vynn/reactivity`.
- Neither platform package imports `vynn`.
- `vynn` does not import either platform renderer and does not re-export renderer APIs.
- A single installed instance of `@vynn/reactivity` owns the Owner tree for a render root.

## Host registration and concurrency

There must not be a module-level mutable `currentHost` variable.

The platform entry point creates a root Owner, then installs its host in that Owner's context before invoking application code. `@vynn/render` owns a private context key and exposes internal helpers equivalent to:

```ts
withRenderHost(owner, host, callback)
getRenderHost()
```

The implementation uses the low-level Owner context API from `@vynn/reactivity/internal`. A render primitive resolves the nearest host from its active Owner ancestry.

Consequences:

- Nested component/branch/row Owners inherit the host without receiving another host instance.
- Two SSR requests can run independently without overwriting a global host.
- A render host is bound to its root Owner for that Owner's lifetime. A nested independent render root uses a separate root Owner with its own host; it does not temporarily overwrite or restore the parent Owner's host.
- The platform host instance may hold request-local state, but it must not store that state in a package-level singleton.

The root Owner and host must be installed together before any compiler-generated render primitive runs.

## Platform-neutral value types

The render package uses opaque object types. It must not import DOM or SSR node types.

```ts
type RenderNode = object;
type RenderElement = RenderNode;
type RenderTemplate = object;

type RenderChild =
  | null
  | undefined
  | boolean
  | string
  | number
  | RenderNode
  | (() => RenderChild)
  | readonly RenderChild[];
```

The host is responsible for recognizing its native nodes. The render package may hold opaque nodes in arrays, WeakMaps, and Owner associations, but it cannot inspect DOM properties or server node classes directly.

## RenderHost surface

The current `RenderHost` interface groups these capabilities by responsibility rather than creating one method for every primitive. Changes to this contract must preserve the renderer-neutral boundary and be verified against both platform hosts.

### Node and range operations

Both platforms provide:

- Create element, text, comment, and fragment nodes.
- Identify whether a value is a host node and classify its kind.
- Read parent, first child, next sibling, namespace, and element name.
- Read and update text content.
- Insert a node before an optional anchor and remove a node.
- Read a node's text content where required by title/text normalization.
- Resolve a renderable child callback into the ordered host nodes representing its output.

These operations let `$nodes`, `$insert`, `$if`, and `$for` share reconciliation and Owner-range logic without touching `Node`, `DocumentFragment`, or SSR-specific classes.

### Template operations

Both platforms provide:

- Create a static template factory from compiled markup and namespace.
- Create a dynamic template factory from compiled markup and namespace.
- Instantiate a template.
- Resolve the first child and a later sibling in compiler order.
- Claim a dynamic slot anchor by its compiler-generated ID.
- Finish any remaining template/hydration work after the dynamic bindings have run.

Browser template parsing and hydration claims are implemented by the client host. Server template parsing and server node creation are implemented by the server host. The renderer-neutral package only calls these operations and exposes stable compiler-facing wrappers.

### Attribute and property operations

Both platforms provide:

- Set/remove a serialized attribute.
- Set a DOM property where the client semantics require it.
- Report raw-HTML content state so insertion can reject children when an `html` prop owns the contents.
- Report the element's local name and namespace for shared attribute validation.

Security and framework-level normalization remain shared in `@vynn/render`:

- Reject invalid attribute names and inline event-handler attributes.
- Validate URL schemes before forwarding values to either host.
- Normalize class/style and known boolean attributes consistently.
- Preserve the distinction between an absent value, `null`, and a falsy value where the public semantics require it.

The host performs the final platform operation. It must not independently reimplement the shared security policy.

### Event operations

Both hosts expose event registration with a disposer.

- Client host installs and removes native listeners.
- Server host returns a no-op disposer and does not serialize executable handlers as HTML attributes.
- `$on` owns the compiler-facing event binding API.
- `$spread` delegates event-shaped props to the same event operation and ordinary props to the shared attribute path.

### Namespace operations

The host provides the namespace active for the current render and computes child namespace transitions for HTML, SVG, and SVG `foreignObject`.

Namespace scopes are synchronous and nestable. Any async generator callback that creates render output after a yield must explicitly re-enter the captured render scope; no ambient async-context API is assumed.

### Hydration and post-hydration operations

The client host provides:

- Whether a root is hydrating.
- Claim/synchronize operations for existing text and element nodes.
- The post-hydration callback scheduler, including the current component-invocation timing required by `onMount`.

The server host provides equivalent no-op or server-resolution behavior where a shared wrapper requires an operation, but it never executes mount callbacks.

A mount callback is registered in reactivity. `@vynn/render` determines which callback registrations belong to a component invocation and schedules them through the host. The host notifies reactivity to execute those callbacks after the correct hydration/mount boundary. The server never flushes them.

### Async and pending-child resolution

The host's child resolver must preserve platform behavior:

- Client: a pending read does not destroy currently rendered nodes; the next successful render reconciles them.
- Server: pending reads are represented through the SSR pending/deferred-node mechanism used by streaming output.
- Both platforms propagate ordinary errors through the Owner error-handler hook from `@vynn/reactivity/internal`.
- The public `Await` and `Catch` semantics remain in `vynn`, not in the platform host.

The reactive pending error type is platform-neutral. SSR pending node classes and streaming serialization stay in `@vynn/server`.

## Render primitive ownership

| Primitive/API | Owner | Responsibility |
|---|---|---|
| `$cmpnt` | `@vynn/render` | Invoke component bodies untracked, keep component semantics transparent to the Owner tree, and schedule only mount callbacks registered by that invocation |
| `$nodes` | `@vynn/render` | Create an Owner-backed output range and reconcile its resolved child nodes |
| `$insert` | `@vynn/render` | Bind dynamic child content to a parent slot and use shared range reconciliation |
| `$text` | `@vynn/render` | Create/claim text through the host |
| `$template`, `$staticTemplate` | `@vynn/render` | Compiler-facing wrappers over host template factories |
| `$child`, `$sibling` | `@vynn/render` | Stable compiler traversal wrappers over host tree operations |
| `$claimTemplateAnchor`, `$finishTemplate` | `@vynn/render` | Compiler slot/finishing wrappers over host template operations |
| `$attr` | `@vynn/render` | Shared attribute normalization/security and host application |
| `$spread` | `@vynn/render` | Diff/spread props and delegate attributes/events |
| `$on` | `@vynn/render` | Compiler-facing event binding over host event operations |
| `$if` | `@vynn/render` | Shared conditional branch/Owner/range lifecycle |
| `$for` | `@vynn/render` | Shared keyed/positional list reconciliation and row Owner lifecycle |
| `$forItemProps` | `@vynn/render` | Adapt a reactive row item to the plain object props contract |
| `$scope` | `@vynn/render` | Transparent Owner scope and host-managed range ownership |
| `$cache` | `@vynn/render` | Renderer-facing memo/cache helper backed by the reactive graph |
| Portal | Platform packages + framework | DOM Portal is client-specific; SSR behavior is server-specific; the public component contract belongs to `vynn` |

The list deliberately excludes Solid-specific public `For`, `Show`, `Switch`, and `Match` components. `$if` and `$for` are compiler/runtime primitives, not those component APIs.

## Component and Owner semantics

- `$cmpnt` does not create an Owner per component invocation. Components remain transparent, matching the current Vynn contract.
- Structural primitives such as `$if`, `$for`, and `$nodes` create the Owners needed for branch, row, and output-range lifetimes.
- All Owners come from `@vynn/reactivity`.
- Node-to-Owner associations and range bookkeeping are renderer-neutral WeakMaps in `@vynn/render`, keyed by opaque `RenderNode` objects.
- Removing a managed range disposes child Owners before removing its host nodes.
- Reused nodes keep their existing Owner associations during keyed moves.
- Mount registration belongs to reactivity. Component invocation boundaries and hydration timing belong to render/client integration.
- Error reporting delegates through the nearest Owner error handler; render does not import `Catch`.

## Compiler-facing export contract

The compiler currently generates imports for:

```ts
$cmpnt
$nodes
$insert
$text
$template
$staticTemplate
$child
$sibling
$claimTemplateAnchor
$finishTemplate
$forItemProps
$attr
$spread
$on
$if
$for
```

The package also owns:

```ts
$scope
$cache
```

These helper exports are intentionally separate from the primary framework API in `vynn`. The compiler runtime import source will be `@vynn/render`.

## Explicitly forbidden in @vynn/render

- Imports of `document`, `window`, `Node`, `Element`, `Text`, `Comment`, `DocumentFragment`, or `HTMLTemplateElement`.
- Server-only node classes, serializers, response objects, streaming queues, or request contexts.
- Imports from `@vynn/client`, `@vynn/server`, or `vynn`.
- A module-global mutable host, request, hydration payload, or active rendering root.
- A second Owner implementation or a separate lifecycle tree.

## Implementation status and next steps

The first renderer-neutral milestone is implemented and tested without importing browser or server-specific node types:

1. Host contract, root-Owner installation, and per-Owner resource-scope metadata.
2. Transparent component invocation, template wrappers, event bindings, cached getters, and lexical render scopes.
3. Managed node ranges, pending-read retention, range cleanup, and shared insertion.
4. Conditional branch ownership, optional keep-alive parking, and positional/keyed list reconciliation.
5. Shared attribute normalization/security and reactive spread bindings.
6. Compiler-facing root exports matching the current helper names, including the seven-argument `$for` call shape and live `$forItemProps` proxy.

The client package now implements DOM operations, namespace transitions, event attachment, CSR mounting, and a first slot-aware hydration path for compatible template trees and text. It has separate jsdom coverage, but does not yet provide full legacy hydration parity: request resource snapshots, lazy-boundary claim queues, title/RCDATA, head reconciliation, streaming patches, and diagnostics remain outstanding.

The next platform package is `@vynn/server`, which must implement request-local server nodes, serialization, and streaming against this host contract. The current render-host test doubles and initial client tests do not prove complete SSR/client parity.

The compiler still imports from the legacy `vynn/render` source in the untouched existing packages. Its import source must switch to `@vynn/render` during cutover, not as part of this isolated package implementation.

No existing renderer code is moved or copied as an implementation shortcut. Existing tests and benchmarks are used to define behavioral expectations.