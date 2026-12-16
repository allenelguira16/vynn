# @vynn/client

Browser DOM host, client mounting, and initial hydration runtime for Vynn.

## Implemented

- A per-render-root DOM host implementing the renderer-neutral `RenderHost` contract.
- DOM node creation, inspection, insertion, removal, text operations, and HTML/SVG namespace transitions, including `foreignObject`.
- Cached static and dynamic compiled-template cloning with compiler slot-anchor lookup.
- Attribute/property and namespaced SVG/XML attribute operations, including raw-HTML ownership tracking.
- Native event listener registration with deterministic disposers.
- A post-mount callback queue so root `onMount` callbacks run only after the initial DOM tree is attached.
- An Owner-scoped async-boundary host that retains fallback DOM while child resources are pending, retries chained pending reads, swaps in resolved children, and cleans up boundary ranges on unmount.
- Opt-in re-suspension support: a persistent Owner-context handler can re-show fallback after later pending reads while parking the existing content subtree, then restore it when pending promises settle.
- `renderToDom()` for mounting into an application Element, DocumentFragment, or selector string. A Document is rejected for CSR mounting; the app mounts into `document.body`.
- `hydrateToDom()` for hydrating either an application Element/DocumentFragment or the complete `Document` tree produced by SSR.
- Document hydration reuses the existing `<html>` and `<body>` tree, preserves the doctype, and treats `<head>` descendants as opaque so static title/metadata and injected client assets remain untouched. Unmounting a Document hydration root preserves the document shell and clears its body content.
- Compatible server-rendered elements/text are reused, text/static-attribute mismatches are synchronized, stale application children/attributes are reconciled, and dynamic content is claimed within compiler slot anchors. Raw-HTML SSR markers and empty-text markers are supported.
- Falsy, tagged, and custom-codec resource snapshot seeding without rerunning client initializers. Tagged values preserve built-in types, cycles, and repeated references.
- Per-instance lazy SSR range claims. Nested lazy ranges remain available for their own later claim, and sibling DOM outside each range is preserved.
- Browser-side `createServerReference()` transport for compiler-generated `"use server"` functions, including tagged arguments/captures, structured error decoding, cookie credentials, and optional `AbortSignal` support through `invokeServerFunction()`.
- Root hydration discovers and preserves unresolved lazy SSR ranges until each lazy component claims its own bounded DOM range.
- Separate local (`current`) and global (`after`) hydration completion barriers defer component mount work until the relevant root/lazy range is ready.
- Suspended or failed render attempts can roll back their active hydration cursor so a retry claims the same server nodes.
- Development mismatch diagnostics report the expected and actual nodes, namespaces, attributes, and DOM location.

## Hydration scope and known limits

This is the first hydration milestone, not full parity with the legacy hydration runtime. The current implementation supports compatible HTML/SVG template trees, text and static-attribute synchronization, compiler slot markers, dynamic children in those slots, and Owner cleanup on failure/unmount.

Remaining parity work: compiler-generated JSX hydration-scope ranges and the legacy scheduler's complete scope-aware global barriers. Root/lazy completion scheduling, claim rollback, and detailed mismatch diagnostics are implemented. RCDATA serialization belongs to static server document rendering, not the client application renderer.


## Tagged resource hydration

The client decodes the shared graph-aware `$AD` resource envelope before exposing values to the reactivity runtime. It preserves Date, Map, Set, BigInt, URL, URLSearchParams, RegExp, Error causes, ArrayBuffer, DataView, typed arrays, cycles, and repeated references. Application types use `registerResourceCodec` from `vynn`; register matching codec implementations on server and client. Malformed entries are ignored independently, so one bad snapshot does not abort application hydration.


## Document integration

CSR and SSR intentionally use different document paths, matching Solid's application integration:

```ts
// CSR: the build/dev integration has already rendered the static Document shell.
renderToDom(() => App({ url: location.href }), document.body);

// SSR hydration: hydrate the same Document + App component tree emitted by the server.
hydrateToDom(
  () => Document({ children: () => App({ url: location.href }) }),
  document,
);
```

The client renderer does not generate the CSR document shell. The Vite/framework integration renders `Document` without app children for CSR. For SSR, it renders `Document` with `App` and hydrates that complete tree in the browser. The client keeps head descendants opaque, preserving static metadata and integration-injected scripts/styles.
