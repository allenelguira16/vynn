# @vynn/reactivity

The reactive graph and generic Owner lifetime foundation for Vynn.

This first extraction owns the shared computation scheduler, dependency graph,
and Owner execution/disposal implementation. The `internal/*` entry points are
for sibling Vynn packages during the migration and are not a stable public API.

The Owner still contains legacy provider-context and hydration-identity fields
because existing renderer and runtime code consumes them. Those concerns will
be moved behind runtime/client/server integrations before the package split is
considered complete.

Reactive primitives that currently depend on runtime, resource hydration, or
renderer integrations will move here only after those dependencies have been
inverted. This package must remain independent of `@vynn/runtime`,
`@vynn/client`, and `@vynn/server`.

The package also owns framework-independent reactive support primitives:
ref branding, abort-controller slots, async settlement, generator execution,
and the base `NotReadyError`. The framework-specific pending boundary error
remains in the compatibility/runtime layer until its boundary integration is
inverted.
