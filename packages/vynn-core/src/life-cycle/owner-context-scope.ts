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

/** Whether an Owner is already visible through another Owner's parent chain. */
function isOwnerAncestorOrSelf(candidate: Owner, owner: Owner): boolean {
  let current: Owner | null = owner;
  while (current) {
    if (current === candidate) return true;
    current = current.parent;
  }
  return false;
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
): T {
  const current = getActiveScope();

  // An ownerless computed inherits Provider context but deliberately
  // drops any render-root resource Owner. A resource-read overlay may be
  // active while a provider context is also inherited, so preserve the
  // context side of that scope and reset only its resource side.
  if (owner === null) {
    if (current === undefined) return callback();

    return runScope({
      [OWNER_SCOPE_KIND]: true,
      ownerContext: getOwnerContextScope() ?? null,
      resourceReadOwner: null,
    }, callback);
  }

  // The graph marks a computed as running for the full getter execution.
  // Use that local state instead of calling back into the graph just to
  // confirm the active computation. Provider/resource accessors still resolve
  // the Owner lazily through activeComputedOwnerResolver when they are read.
  if (current === undefined && computation.running === true) {
    return callback();
  }

  const inheritedContextOwner = current
    ? getOwnerContextScope()
    : undefined;

  // A render/provider scope can supply context independently of the lifecycle
  // Owner captured by a computation. Preserve that context when it is not
  // already reachable through the computation Owner's parent chain. When it
  // is an ancestor, use the ComputedNode scope so nearer descendant context
  // values remain visible.
  if (
    current &&
    inheritedContextOwner !== undefined &&
    (
      inheritedContextOwner === null ||
      !isOwnerAncestorOrSelf(inheritedContextOwner, owner)
    )
  ) {
    return runScope({
      [OWNER_SCOPE_KIND]: true,
      ownerContext: inheritedContextOwner,
      resourceReadOwner: owner,
    }, callback);
  }

  if (
    current &&
    inheritedContextOwner === owner &&
    getResourceReadOwnerScope() === owner
  ) {
    return callback();
  }

  if (getComputedScopeOwner(computation) === owner) {
    return runScope(computation, callback);
  }

  // The computed node's parent may differ from the explicitly captured Owner.
  // Keep that Owner in a transient overlay for this synchronous getter.
  return runScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: owner,
    resourceReadOwner: owner,
  }, callback);
}
