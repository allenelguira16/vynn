import {
  $renderEffectInternal,
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner
} from "@vynn-new/reactivity";

/** Compiler-planned binding groups share one render computation. */
export function templateEffect(update: () => void): void {
  // Binding effects rerun to patch stable DOM, but getters may lazily create
  // child render blocks (for example a component's children fragment).
  // Keep those blocks in the surrounding structural scope rather than making
  // them children of this short-lived update computation.
  const owner = getOwner();
  $renderEffectInternal(() => runWithOwner(owner, update));
}

/** Creates a transparent structural scope without consuming hydration identity. */
export function createRenderScope(parent: Owner | null = getOwner()): Owner {
  return createOwner(parent, { identity: false });
}

export function runInRenderScope<T>(scope: Owner, callback: () => T): T {
  return runWithOwner(scope, callback);
}

export function disposeRenderScope(scope: Owner): void {
  disposeOwner(scope);
}
