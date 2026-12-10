// Benchmark from the package source so public APIs and diagnostic internals
// resolve to one module instance. The package build is still run separately.
export {
  $computed,
  $effect,
  $renderEffect,
  $state,
  $store,
  batch,
  createOwner,
  createRoot,
  disposeOwner,
  registerCleanup,
  runWithOwner,
  untrack
} from "../../../packages/core/src/index";

export {
  $attr,
  $for,
  $if,
  $insert,
  $nodes,
  $spread
} from "../../../packages/core/src/render/index";

export { renderToDOM } from "../../../packages/core/src/client/index";

// Internal diagnostics must share the owner/commit singletons used above.
export { beginDOMCommit, endDOMCommit } from "../../../packages/core/src/render/commit";
export { getOwner, registerOwnerMount } from "../../../packages/core/src/life-cycle/owner";
