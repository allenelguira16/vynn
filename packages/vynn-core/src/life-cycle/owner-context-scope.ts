import type { Owner } from "./owner";
import {
  getOwnerExecutionScopeValue,
  runWithOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "./owner-execution";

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

const OWNER_CONTEXT_SCOPE_KEY = "vynn.owner-context.scope";
const ACTIVE_COMPUTED_OWNER_RESOLVER_KEY =
  "vynn.owner-context.active-computed-owner-resolver";

function getActiveComputedOwnerResolver():
  | (() => Owner | null | undefined)
  | undefined {
  return getOwnerExecutionScopeValue<() => Owner | null | undefined>(
    ACTIVE_COMPUTED_OWNER_RESOLVER_KEY,
  );
}

/**
 * Installs the graph's active-computed Owner resolver without importing the
 * graph here and creating a lifecycle/reactivity module cycle.
 */
export function setActiveComputedOwnerResolver(
  resolver: (() => Owner | null | undefined) | undefined,
): void {
  setOwnerExecutionScopeValue(ACTIVE_COMPUTED_OWNER_RESOLVER_KEY, resolver);
}

function getActiveScope(): ScopeValue | undefined {
  return getOwnerExecutionScopeValue<ScopeValue>(OWNER_CONTEXT_SCOPE_KEY);
}

function runScope<T>(scope: ScopeValue, callback: () => T): T {
  return runWithOwnerExecutionScopeValue(
    OWNER_CONTEXT_SCOPE_KEY,
    scope,
    callback,
  );
}

function isOverlay(scope: ScopeValue): scope is ScopeOverlay {
  return OWNER_SCOPE_KIND in scope;
}

/** Current Owner used for inherited Provider/context lookups. */
export function getOwnerContextScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return getActiveComputedOwnerResolver()?.();

  return isOverlay(scope)
    ? scope.ownerContext
    : getComputedScopeOwner(scope);
}

/** Current render-root Owner used by nested async resource reads. */
export function getResourceReadOwnerScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return getActiveComputedOwnerResolver()?.();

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

  // An ownerless computed already runs with a null lifecycle Owner. When no
  // inherited context scope exists, the default Provider/resource lookups
  // resolve to null without installing a temporary ComputedNode scope.
  if (current === undefined && owner === null) return callback();

  // The graph marks a computed as running for the full getter execution.
  // Use that local state instead of calling back into the graph just to
  // confirm the active computation. Provider/resource accessors still resolve
  // the Owner lazily through activeComputedOwnerResolver when they are read.
  if (current === undefined && computation.running === true) {
    return callback();
  }

  if (
    current &&
    getOwnerContextScope() === owner &&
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
