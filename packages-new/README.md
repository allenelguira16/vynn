# Vynn Next Stack

This directory is the isolated replacement implementation for Vynn's compiler,
renderer, and server runtime. The compiler, renderer, server, and Vite packages currently use the
@vynn-next/* names while the original @vynn/* packages remain the production
baseline. New independently recreated features use the @vynn-new/* namespace.

The initial vertical slice establishes three contracts:

- @vynn-next/compiler: Oxc parsing, JSX-to-IR lowering, mixed static/dynamic
  template extraction, binding-path planning, DOM and SSR code generation, and
  source-module transforms that preserve surrounding imports and local scope.
- @vynn-next/render: browser-native template cloning, stable text/content slots,
  DOM ranges, grouped template effects, keyed/positional list reconciliation, and
  structural branch ownership. Row Owners double as item Sources to avoid one
  additional reactive object per row.
- @vynn-next/server: HTML serialization, chunked ReadableStream output,
  request-local context, and streaming execution under the active Owner.
- @vynn-next/vite-plugin: client/SSR transform dispatch, explicit
  `src/entry-client.*` hydration and `src/entry-server.*` rendering entries,
  plus a compatibility path for conventional `src/App.*` applications. It also
  integrates the new server-function transform and development RPC endpoint.
- @vynn-new/reactivity: independent reactive graph, derived/render/effect
  scheduling, Owner lifecycle and context, async resources, hydration registry,
  and deep object/collection stores. It preserves the established public API
  while leaving the legacy package intact.
- @vynn-new/server-functions: isolated function-level `"use server"` compiler,
  client RPC references, Fetch-compatible server handler, tagged serialization,
  and async-resource hydration serialization. The existing
  `@vynn/server-function` package remains untouched.

The VRE2 renderer and server now consume the independent @vynn-new/reactivity
package. It owns a new dependency graph, priority scheduler, Owner lifecycle,
async resource model, and deep store proxy. It does not import or wrap the legacy
@vynn/reactivity implementation; both packages remain available side by side.

## Commands

    pnpm --filter @vynn-next/compiler check
    pnpm --filter @vynn-next/render check
    pnpm --filter @vynn-next/server check
    pnpm --filter @vynn-new/reactivity check
    pnpm --filter @vynn-new/reactivity test
    pnpm --filter @vynn-new/server-functions check

    pnpm build:new
    pnpm check:new

    pnpm --filter @vynn-next/compiler test
    pnpm --filter @vynn-next/render test
    pnpm --filter @vynn-next/server test

The compiler can lower JSX render expressions inside complete source modules and emit browser or server code from the shared Render IR. The module transform collects non-overlapping outer JSX subtrees throughout JavaScript expressions, including sibling JSX values inside objects, arrays, and call arguments; nested JSX remains part of its parent render tree. The row-expression rewriter handles common lexical shadowing within mapped render callbacks, but full module-wide lexical scope/dependency analysis, the complete Vynn JSX/API surface, and broader hydration-aware code generation remain in progress.

The VRE2 Vite plugin enables server functions with `serverFunctions: true`. It
transforms function-level `"use server"` directives for browser RPC references
and server implementations, and mounts the RPC handler in Vite development
middleware. The SSR example covers a real browser-to-server call. Production RPC
bundling and deployment adapters have not been implemented yet.

The server accepts compiler-generated chunk iterators and streams them without
constructing an SSR node tree. `Await` supports shell-first streaming: the root
shell is flushed before async boundary patches, and nested boundaries resolve
independently. Resolved values travel with patches using the shared tagged
server-function serializer. During hydration, the client claims the existing
server subtree and attaches compiled bindings and event handlers to those same
DOM nodes rather than recreating the subtree. Already-resolved SSR boundaries
use the same payload handoff. Custom values require matching codecs in the
server and client bundles; when a value cannot be decoded, the streamed HTML is
displayed until the client value is available.

The same root-anchor protocol now also covers root-level dynamic text,
conditional branches, keyed lists, and component boundaries. Integration tests
compile the same source for SSR and CSR, hydrate the emitted HTML, verify that
server nodes are retained, and exercise live attribute, spread, event, ref,
conditional, and keyed-list updates. This is still an incremental parity pass:
unsupported parser contexts such as `iframe`, `noscript`, and `plaintext`, broader
JSX/API compatibility, full async resource semantics, and comprehensive
browser-level hydration coverage remain in progress.

The legacy packages remain in the default build and provide the correctness,
performance, and memory baseline until the new stack passes compatibility and
benchmark gates.


## VRE2 renderer memory benchmark

Build and run the isolated renderer's keyed-row memory profile:

    pnpm --filter @vynn-next/render bench:memory

The script runs 100, 1,000, and 5,000 keyed rows and reports mount time,
keyed-update time, JS heap bytes per row, and retained JS heap after disposal.
It uses Node/V8 with jsdom. Those results measure JavaScript heap and jsdom
objects, **not browser-native DOM memory**. For browser-native memory, run the
same workloads in Chromium with DevTools Protocol heap snapshots and compare
after forced GC; do not mix those values with this script's heap numbers.


### Raw-text hydration

VRE2 hydrates dynamic text in HTML RCDATA elements (`textarea` and `title`) and raw-text elements (`script`, `style`, and `xmp`) without inserting comment anchors into parser-sensitive content. The compiler marks the opening element, SSR emits the ordered text payload, and the client adopts the existing element and text node. Dynamic RCDATA values are HTML-escaped on the server. Dynamic raw-text values are emitted as text and must not be used as an untrusted code-generation boundary. Contexts such as `iframe`, `noscript`, and `plaintext` remain on the structural fallback and are not covered by this hydration path.


### Form-control hydration

During hydration, VRE2 preserves user-edited form state instead of blindly replacing it with the initial client props. Input values and checkbox states are compared with their SSR defaults, textarea values are compared with their default text, and option selection is compared with the select's default selection. When a control is still at its server default, the client value is applied normally. After hydration, reactive bindings remain controlled and subsequent state updates apply as usual.


### SVG and MathML hydration

VRE2 parses and hydrates SVG and MathML templates in their native namespaces. SVG HTML integration points (`foreignObject`, `desc`, and `title`) switch their HTML children back to the HTML namespace. MathML text integration points (`mi`, `mo`, `mn`, `ms`, and `mtext`) likewise use HTML children, while the `mglyph` and `malignmark` exceptions remain MathML. `annotation-xml` switches to HTML children when its statically declared `encoding` is `text/html` or `application/xhtml+xml`.

Dynamic SVG attributes retain their case-sensitive names, and namespaced attributes such as `xlink:href` and `xml:lang` are applied with their proper namespace URIs. The current `annotation-xml` namespace decision requires a static `encoding` value; dynamic encoding-driven parsing remains unsupported.


### Table row-list hydration

When static `<tr>` elements or compiled lists of `<tr>` elements are placed directly under `<table>`, VRE2 emits an explicit `<tbody>` section. This keeps SSR parsing, client template parsing, binding paths, and keyed row-range insertion aligned instead of relying on the browser to synthesize a section around only the server markup.


### Template-content hydration

Bindings inside HTML `<template>` elements resolve through `HTMLTemplateElement.content`, and hydration claims the inert fragment without replacing its nodes. This keeps nested binding paths aligned with the DOM API, where template descendants are not ordinary element child nodes.


### JSX-valued component props

Named component props can receive compiled JSX values, arrays of render values, conditionals (including reactive branch switches), logical `&&`, and JSX-producing `.map()` expressions. The client exposes a cached render value and the server exposes a cached async chunk iterator, allowing components to render the same prop through their normal child path. Direct JSX props, conditional branch updates, arrays, and keyed mapped values are covered in CSR/SSR integration tests. JSX nested inside arbitrary object/spread expressions or assigned to intrinsic DOM attributes is rejected with a compiler diagnostic rather than emitted as invalid JavaScript.


### Loop-expression lexical scopes

Row-expression rewriting now tracks destructured parameters, block declarations, catch bindings, loop bindings, function parameters and declarations, function-scoped `var` bindings, and named class-expression scopes. In particular, function `var` bindings do not leak into default-parameter initializers, and named class-expression bindings do not shadow the outer row value in the class heritage expression. This narrows the rewrite to bindings that are actually in scope; full module-wide dependency analysis remains a separate compiler milestone.


### JSX render-prop whitespace

Component render-prop detection ignores formatting-only JSX text nodes around a single callback. Multiline indentation no longer causes the callback to fall back to a dynamic text expression, which could otherwise leave nested JSX uncompiled in development builds.


## Router integration boundary

The VRE2 stack now exposes the lifecycle and request contracts needed by a
separate `@vynn-new/router` package:

- The browser root is created with `mount(render, container)` or
  `hydrate(render, container)` from `@vynn-next/render`. Both return a
  `RenderRoot` with an explicit `dispose()` method.
- Route and layout scopes can be owned with `createOwner(parent)`, entered with
  `runWithOwner(owner, callback)`, and cleaned up with `onDestroy(callback)`.
  `onMount(callback)` runs after the owning render tree is committed. Nested
  route owners are mounted automatically when attached beneath a mounted root.
- Context values use `setOwnerContext` and `getOwnerContext`; route context
  should be passed through Owner scopes rather than stored in module globals.
- Server rendering uses `renderToServer(() => App(), mode, request)` from
  `@vynn-next/server`. The per-request context exposes `request`, an abort
  `signal`, request-local `locals`, and mutable response `status`,
  `headers`, `nonce`, and `cookies`.
- Async route data can use `@vynn-new/reactivity` resources and the existing
  `Await` boundary. The router should not depend on compiler IR, renderer
  internals, or direct mutation of Owner fields.

This is the integration contract for beginning the router package, not a claim
that route matching, navigation, history management, or production deployment
adapters already exist.
