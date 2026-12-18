import type { Owner } from "./owner";

const OWNER_SCOPE_KIND = Symbol("vynn.owner-context-scope");

type ScopeOverlay = {
  [OWNER_SCOPE_KIND]: true;
  ownerContext: Owner | null | undefined;
  resourceReadOwner: Owner | null | undefined;
};

type ComputedOwnerScope = object & {
  parent: Owner | null;
  computedOwner?: Owner | null;
  /** True only while the graph is executing this computed getter. */
  running?: boolean;
};

function getComputedScopeOwner(scope: ComputedOwnerScope): Owner | null {
  return scope.parent ?? scope.computedOwner ?? null;
}

type ScopeValue = ScopeOverlay | ComputedOwnerScope;

let activeOwnerScope: ScopeValue | undefined;
let activeComputedOwnerResolver: (() => Owner | null | undefined) | undefined;

/**
 * Installs the graph's active-computed Owner resolver without importing the
 * graph here and creating a lifecycle/reactivity module cycle.
 */
export function setActiveComputedOwnerResolver(
  resolver: (() => Owner | null | undefined) | undefined,
): void {
  activeComputedOwnerResolver = resolver;
}

function getActiveScope(): ScopeValue | undefined {
  return activeOwnerScope;
}

function runScope<T>(scope: ScopeValue, callback: () => T): T {
  const previous = activeOwnerScope;
  activeOwnerScope = scope;

  try {
    return callback();
  } finally {
    activeOwnerScope = previous;
  }
}

function isOverlay(scope: ScopeValue): scope is ScopeOverlay {
  return OWNER_SCOPE_KIND in scope;
}

/** Current Owner used for inherited Provider/context lookups. */
export function getOwnerContextScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return activeComputedOwnerResolver?.();

  return isOverlay(scope)
    ? scope.ownerContext
    : getComputedScopeOwner(scope);
}

/** Explicit lookup scope installed by a Provider/context overlay, if any. */
export function getExplicitOwnerContextScope(): Owner | null | undefined {
  const scope = getActiveScope();
  return scope && isOverlay(scope) ? scope.ownerContext : undefined;
}

/** Current render-root Owner used by nested async resource reads. */
export function getResourceReadOwnerScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return activeComputedOwnerResolver?.();

  return isOverlay(scope)
    ? scope.resourceReadOwner
    : getComputedScopeOwner(scope);
}

/** Runs a Provider lookup scope while preserving any active resource scope. */
export function runWithOwnerContextScope<T>(
  owner: Owner | null,
  callback: () => T,
): T {
  const current = getActiveScope();
  if (current && getOwnerContextScope() === owner) return callback();

  return runScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: owner,
    resourceReadOwner: getResourceReadOwnerScope(),
  }, callback);
}

/** Runs a resource-read scope while preserving any active Provider scope. */
export function runWithResourceReadOwnerScope<T>(
  owner: Owner | null,
  callback: () => T,
): T {
  const current = getActiveScope();
  if (current && getResourceReadOwnerScope() === owner) return callback();

  return runScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: getOwnerContextScope(),
    resourceReadOwner: owner,
  }, callback);
}

/**
 * Computed getters use one synchronous scope for both Provider lookup and
 * resource ownership. The ComputedNode itself carries the stable Owner value,
 * avoiding a new scope object allocation for every computed execution.
 */
export function runWithComputedOwnerScopes<T>(
  owner: Owner | null,
  computation: ComputedOwnerScope,
  callback: () => T,
  contextOwner: Owner | null = owner,
): T {
  const current = getActiveScope();

  // An ownerless computed with no captured Provider scope already has the
  // correct null context and resource scopes. A captured context Owner must
  // remain available even though the computation itself has no lifecycle Owner.
  if (current === undefined && owner === null && contextOwner === null) return callback();

  // The graph marks a computed as running for the full getter execution.
  // Use that local state instead of calling back into the graph just to
  // confirm the active computation. Provider/resource accessors still resolve
  // the Owner lazily through activeComputedOwnerResolver when they are read.
  if (current === undefined && computation.running === true && contextOwner === owner) {
    return callback();
  }

  if (
    current &&
    getOwnerContextScope() === contextOwner &&
    getResourceReadOwnerScope() === owner
  ) {
    return callback();
  }

  if (
    getComputedScopeOwner(computation) === owner &&
    contextOwner === owner
  ) {
    return runScope(computation, callback);
  }

  // Provider lookup and resource ownership are independent for a computed
  // created inside a deferred accessor. Keep the captured Provider scope while
  // retaining the computation's original resource Owner.
  return runScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: contextOwner,
    resourceReadOwner: owner,
  }, callback);
}
