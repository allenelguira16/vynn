# Rendering and Compiler Rewrite

- Status: Proposed
- Target branch: `rewrite`
- Scope: `@vynn/compiler`, `@vynn/render`, `@vynn/client`, `@vynn/server`
- Public API goal: preserve the existing Vynn JSX and component API unless a demonstrated semantic defect requires a separately reviewed change.

## 1. Purpose

This rewrite is a clean architectural reconsideration of Vynn's compiler and rendering runtime. It is not a continuation of an experimental reactivity branch.

The goal is a renderer that is predictable, efficient, small, debuggable, and correct across client rendering, server rendering, and hydration.

The rewrite must optimize for correctness first. Performance work is accepted only when it preserves specified semantics and is supported by repeatable benchmarks.

## 2. Non-goals

The first implementation does not:

- Rewrite the reactivity package.
- Replace Oxc or esrap without evidence that either is a bottleneck.
- Introduce a virtual DOM.
- Ship a generic rendering-plan interpreter to production.
- Require users to write render functions or provide lazy children manually.
- Implement partial/resumable hydration before ordinary hydration is reliable.
- Promise O(1) for arbitrary list replacement, arbitrary reordering, initial mounting, or hydration.
- Change the public Vynn API merely to make the internal implementation easier.

The renderer may depend on a small, documented reactivity contract. That contract must be audited before implementation and must not depend on an experimental branch.

## 3. Architectural model

The runtime is organized around four concepts:

1. **Component scope**: logical component execution, context, lifecycle, and disposal.
2. **Template**: reusable static host structure.
3. **Binding**: one dynamic expression connected to one known target.
4. **Region**: a bounded structural area that owns dynamic child content.

These concepts are independent. A component does not necessarily produce an element. A fragment can contain multiple roots without creating a component. A binding does not require a new component scope. A provider changes logical context without changing the DOM.

### 3.1 Component execution and ownership

A component executes once for a particular render instance. Reactive changes update bindings or structural regions; they do not rerun the component body.

Component invocation is transparent to the reactivity Owner by default. Do not allocate one Owner per component merely to represent the function call. The component executes in the active render scope, and its state/effects/lifecycle registrations belong to the nearest owning scope.

Explicit lifetime boundaries create Owners where isolation and disposal are required:

- root render/request;
- conditional and dynamic child regions;
- keyed list rows;
- context providers;
- explicit scopes;
- async/error boundaries when their lifetime requires it.

A component's `onMount` callback is registered against the active scope and is scheduled by the component wrapper after the relevant client hydration/mount phase. `onDestroy` cleanup belongs to that same active scope. Removing the containing region disposes the component's work; a DOM node being detached externally does not implicitly dispose it.

Props remain lazy accessors where required to preserve reactive reads. Children are represented internally as deferred child plans (the current getter form is an implementation detail), and the plan is evaluated only when the receiving component reads `props.children`. This is essential for providers: child components must execute after the provider establishes its context frame. Context follows logical component ancestry, never DOM ancestry.

Every explicit Owner must dispose deterministically and exactly once. Disposal must be safe after partial initialization and must not leak errors in cleanup. The compiler and renderer must not introduce per-component Owners unless a measured semantic requirement justifies one.

### 3.2 Template

A template describes static host structure and the locations of dynamic targets.

Template definitions are module-level and reusable. Each mounted component instance gets its own host nodes and target references.

A template definition must not retain instance DOM nodes, component props, state, or closures.

The compiler should emit direct target references or compact deterministic paths that are resolved once during mount/hydration. Reactive updates must not search the DOM for their target.

### 3.3 Binding

A binding represents one independently updateable dynamic value, such as:

- text;
- attribute;
- DOM property;
- class or style;
- controlled form value;
- event handler reference;
- ref callback.

A binding is created once, tracks only dependencies read by its expression, and updates only its target. Equality checks must follow the semantics of the target rather than blindly applying one equality rule to every kind of value.

Static event handlers should be installed once. A changing callback should normally update a stable handler cell rather than repeatedly detach and attach listeners.

### 3.4 Region

A region owns structural output whose shape or membership can change:

- conditional branch;
- fragment/dynamic child sequence;
- component child range;
- list;
- Await boundary;
- error boundary;
- portal target where applicable.

A region has explicit insertion boundaries or an equivalent host-specific representation. It is responsible for mounting, updating, moving, and disposing only its own content.

Text interpolation is a binding, not a general-purpose child reconciliation operation.

## 4. Compiler pipeline

Keep the existing parser/printer infrastructure initially. Replacing tools is a separate decision that requires profiling and compatibility evidence.

The compiler pipeline is:

1. Parse source and preserve diagnostics/source locations.
2. Analyze lexical bindings, component declarations, JSX names, and namespaces.
3. Normalize JSX semantics, including fragments, props, children, spreads, events and refs.
4. Classify output into static templates, bindings, component calls, and structural regions.
5. Build a small compiler-only render plan.
6. Validate the plan and report unsupported or ambiguous cases at the original source location.
7. Optimize only semantics-preserving operations.
8. Emit target-specific code for the browser or server.
9. Print code and source maps.

The render plan is an internal compiler representation. It is not shipped to the browser and is not interpreted at runtime.

### 4.1 Compiler IR requirements

The initial IR should represent:

- static host templates;
- template target descriptors;
- dynamic binding expressions;
- component callsites and props;
- deferred child plans;
- fragments;
- conditional regions;
- list regions and optional key selectors;
- async/error boundaries;
- source locations and stable callsite identities.

Keep source AST nodes or source spans attached until diagnostics and code generation are complete.

Do not build a large general-purpose IR framework. Add a node kind only when a real JSX/runtime construct requires it.

### 4.2 Child evaluation and context

Component children must be instantiated under the logical context of the component that receives them.

The compiler may use an internal child plan or factory, but public `props.children` should retain Vynn's intended value semantics. Do not force users to manually call children functions as a framework convention.

Children must not be eagerly instantiated before a provider establishes its context.

A wrapper that does not provide context must transparently preserve the inherited context for descendants. Context follows logical component ancestry, never DOM ancestry.

### 4.3 Static extraction

Static structure should be hoisted and deduplicated at module scope. Dynamic targets should be identified at compile time.

Compile-time evaluation is allowed only for expressions proven safe and pure. Do not execute arbitrary user expressions during compilation.

The compiler should avoid generating a general runtime child walker when it can emit a direct text/property binding or a dedicated region operation.

## 5. Renderer execution model

The browser renderer should expose a small internal set of primitives with clear ownership:

- instantiate a template;
- resolve/claim a compiled target;
- create and dispose a binding;
- create, update, move and dispose a region;
- create and dispose a component scope.

These are semantic responsibilities, not necessarily public exports.

The hot path should avoid repeated generic host dispatch when the target is known to be a DOM node. Platform abstraction may remain at coarse boundaries, but its cost must be measured before deciding whether to remove or specialize it.

Do not make a single helper responsible for child normalization, dependency tracking, node-array reconciliation, DOM mutation, and owner disposal.

### 5.1 Static DOM

Static nodes are created from a cached browser template and cloned per instance. Static nodes do not receive reactive subscriptions or per-node owners.

### 5.2 Dynamic bindings

The compiler identifies the target. The runtime installs the binding and retains the reference. Updating a text expression should not traverse the parent, enumerate siblings, or recreate the containing element.

### 5.3 Structural regions

Regions own their inserted nodes and nested scopes. Moving a keyed row must preserve the row's component scope and DOM identity. Removing a row must dispose only that row and descendants.

The renderer must tolerate partial creation failures: every successfully created resource must be either committed to its parent scope or cleaned up before the error escapes.

## 6. List semantics

Lists have two explicit identity modes:

- **Keyed**: identity is determined by a compiler-extracted or explicitly supplied stable key.
- **Positional**: identity follows the item's position.

A JSX `key` is reconciliation metadata, not an ordinary component prop.

Keyed reconciliation should begin with cheap paths: unchanged input, append, tail removal, common prefix/suffix, and keyed reuse. A general reorder path may use an LIS-based strategy if measurements show that minimizing DOM moves matters for Vynn's workloads.

Use a map for average O(1) key lookup. Do not claim that arbitrary full-array replacement or arbitrary reorder is O(1): discovering the new sequence requires inspecting it.

List semantics must specify duplicate keys, missing keys, key changes, item replacement, index updates, nested lists, fragments as row roots, and async rows.

Collection-level mutation hints may be explored later. They must not compromise correctness for ordinary arrays or external iterables.

## 7. SSR and hydration

SSR and browser execution are separate backends over the same compiler semantics. They do not need to share every low-level implementation function.

### 7.1 Server rendering

The server backend should serialize static chunks and dynamic values directly where possible. It must escape text and attributes correctly and preserve HTML parsing rules for namespaces, void elements, raw-text/RCDATA elements, and table contexts.

Streaming requires explicit async boundary identities and ordered output/patch semantics. The server must have request-local component scopes, context, resources, and cleanup. Concurrent requests must never share mutable render context.

Do not commit to a direct writer or an SSR node tree until benchmarks and streaming requirements demonstrate which is simpler and faster. The key invariant is that an SSR virtual node tree must not become the canonical runtime representation used by the browser.

### 7.2 Hydration

Hydration claims existing DOM; it does not clone and insert a second copy of the template.

The compiler must provide deterministic structural information for:

- template roots and child structure;
- dynamic text and property targets;
- region boundaries;
- component callsites;
- list item identity;
- async/error boundaries.

Markers should be selective. Static elements should not receive identifiers without a demonstrated need.

Hydration must preserve user-edited form values where browser interaction occurred before hydration, attach listeners without replacing elements, and produce diagnostics tied to source locations.

A mismatch should recover at the smallest safe boundary. Recovery must dispose partially created scopes and bindings and must not leave duplicate DOM or subscriptions.

### 7.3 State and async transfer

Only values with a defined serialization contract may be transferred. Runtime context objects, owners, proxies, functions, and arbitrary cyclic objects are not serialized as-is.

The client reconstructs component scopes and context relationships. Server-resolved resources should be adopted by the client when their serialized representation is valid, avoiding an unnecessary duplicate request during hydration.

Lifecycle operations such as browser timers and DOM listeners must not run during SSR. Client mount callbacks run only after the relevant component has been mounted or claimed successfully.

## 8. Complexity and performance contract

These are targets, not blanket guarantees:

| Operation | Target |
| --- | --- |
| Read a reactive value | O(1) |
| Update one known text/attribute/property target | O(1) target operation |
| Notify reactive subscribers | O(number of subscribers notified) |
| Initial mount | O(number of nodes created) |
| Initial hydration | O(number of nodes claimed) |
| Lookup keyed row | O(1) average |
| Update unchanged row content | O(number of affected row bindings) |
| Append one keyed row | O(1) average bookkeeping, excluding DOM/browser costs |
| Replace an entire list | O(n) |
| Arbitrary reorder | O(n) or O(n log n), depending on selected strategy |
| Dispose a subtree | O(size of disposed subtree) |

A single isolated binding update should not become more expensive merely because unrelated DOM exists elsewhere in the application.

Benchmarks must report mount time, update time, DOM mutations, computation executions, allocations, retained heap, hydration time, and bundle size. Compare equivalent workloads and equivalent rendering modes.

## 9. Required architectural fixtures

These fixtures are acceptance gates, not optional demos:

1. Counter: static template and direct text binding.
2. Multiple bindings: dependency isolation and batching.
3. Component nesting: component execution, props and children.
4. Contexts: nearest-provider lookup, provider isolation, shadowing and cleanup.
5. Wrapper/fragments: multiple roots and transparent context propagation.
6. Conditional: branch mount, reuse policy and disposal.
7. Keyed list: insertion, deletion, replacement, reorder and stable row identity.
8. PokeDex/Await: async store, pending/resolved states, list updates and pagination.
9. Error boundary: failure during initialization and update, fallback and disposal.
10. SSR + hydration: identical semantics, preserved DOM identity, form state and no duplicate resource fetch.
11. Concurrent SSR requests: request-local context and resource isolation.
12. Large tree: scaling and retained-memory profile.

Each applicable fixture must run in CSR, string SSR, streaming SSR, and hydration.

Tests must assert more than text output: component invocation counts, DOM identity, event behavior, lifecycle calls, subscription cleanup, and absence of cross-instance/request leakage.

## 10. Migration strategy

The rewrite is developed on the `rewrite` branch, based on `master`.

The existing implementation remains available while the new path is developed. Do not delete or replace existing runtime helpers until the new implementation passes the relevant fixture gates.

Implementation proceeds in vertical slices:

1. Audit and freeze observable semantics.
2. Implement compiler plan generation for static templates and direct bindings.
3. Implement browser mount for that subset.
4. Implement matching SSR output.
5. Implement hydration claiming for that subset.
6. Add components, scopes, children, contexts and fragments.
7. Add conditional and keyed-list regions.
8. Add Await, error boundaries and streaming.
9. Profile, optimize, and migrate the public compiler/runtime path.
10. Remove superseded code only after all fixtures and compatibility tests pass.

Each slice must have tests and benchmark evidence before expanding scope. No experimental reactivity rewrite is bundled into this project.

## 11. Open design questions

These must be resolved through implementation evidence, not assumption:

- What is the smallest component-scope representation that preserves lifecycle and context?
- Which parts of the current reactivity Owner contract are required by rendering?
- Can the browser template backend use compact indexed references without runtime tree walking?
- Which structural markers are required for robust hydration across browser HTML parsing normalization?
- Should SSR use a direct writer, a compact segment structure, or a hybrid for streaming?
- Which list fast paths materially improve real applications?
- When does a platform host abstraction cost enough to justify specialization?
- Which generated-code forms provide the best balance of runtime speed, bundle size, source maps and debuggability?

## 12. Completion criteria

The rewrite is not complete when a counter renders.

It is complete when all architectural fixtures pass in all applicable modes, cleanup and hydration are reliable under failure, public API compatibility is documented, and benchmarks show competitive performance without unbounded memory or code-size regressions.
