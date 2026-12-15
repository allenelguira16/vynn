import type { Owner } from "@vynn/reactivity";
import {
  getOwnerExecutionScopeValue,
  runWithOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "@vynn/reactivity/internal/owner-execution";

const OWNER_SCOPE_KIND = Symbol.for("vynn.owner-context.scope-kind");

type ScopeOverlay = {
  [OWNER_SCOPE_KIND]: true;
  ownerContext: Owner | null | undefined;
  resourceReadOwner: Owner | null | undefined;
};

type ComputedOwnerScope = object & {
  parent: Owner | null;
  computedOwner?: Owner | null;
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

/** Installs the graph's active-computed Owner resolver without importing graph. */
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

export function getOwnerContextScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return getActiveComputedOwnerResolver()?.();

  return isOverlay(scope)
    ? scope.ownerContext
    : getComputedScopeOwner(scope);
}

export function getResourceReadOwnerScope(): Owner | null | undefined {
  const scope = getActiveScope();
  if (!scope) return getActiveComputedOwnerResolver()?.();

  return isOverlay(scope)
    ? scope.resourceReadOwner
    : getComputedScopeOwner(scope);
}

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

export function runWithComputedOwnerScopes<T>(
  owner: Owner | null,
  computation: ComputedOwnerScope,
  callback: () => T,
): T {
  const current = getActiveScope();

  if (current === undefined && owner === null) return callback();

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

  return runScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: owner,
    resourceReadOwner: owner,
  }, callback);
}
