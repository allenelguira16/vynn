import { createOwner, getOwner, runWithOwner, type Owner } from "../life-cycle/owner";

/**
 * Optional client hydration services.
 *
 * Shared renderer modules depend on this small facade instead of importing the
 * hydration implementation. hydrateToDOM installs the real services; ordinary
 * client rendering keeps the bridge inert and can tree-shake hydration code.
 */
export type ServerRenderedLazyRange = {
  start: Text;
  end: Text;
  nodes: Node[];
};

export type ServerRenderedHydrationScopeRange = {
  start: Text;
  end: Text;
};

type HydrationRuntime = {
  isClaimActive: () => boolean;
  isHydrating: (waitForLazy?: boolean) => boolean;
  claimElement: <T extends Element>(expectedTag?: string, expected?: Element) => T | undefined;
  claimText: (expected?: Text) => Text | undefined;
  shouldDeferTextClaim: () => boolean;
  beginClaim: () => object | undefined;
  commitClaim: (snapshot: object | undefined) => void;
  rollbackClaim: (snapshot: object | undefined) => void;
  beginDiagnostics: () => number;
  commitDiagnostics: (transaction: number | undefined) => void;
  rollbackDiagnostics: (transaction: number | undefined) => void;
  isElementCompatible: (
    node: Element | undefined,
    expectedTag: string,
    expectedNamespace: string,
  ) => boolean;
  synchronizeText: (node: Text | undefined, expectedText: string) => node is Text;
  diagnoseAttribute: (element: Element, name: string, expectedValue: string | null) => void;
  withServerRenderedLazy: <T>(lazyID: string, callback: () => T) => T;
  getServerRenderedLazyRange: (lazyID: string) => ServerRenderedLazyRange | undefined;
  finishServerRenderedLazy: (lazyID: string) => void;
  discardServerRenderedLazy: (lazyID: string) => void;
  discardServerRenderedHydrationScope: (id: string) => void;
  withServerRenderedHydrationScope: <T>(id: string, owner: Owner, callback: () => T) => T;
  getServerRenderedHydrationScopeRange: (id: string) => ServerRenderedHydrationScopeRange | undefined;
  runAfterHydration: (callback: () => unknown, waitForLazy?: boolean) => void;
};

let hydrationRuntime: HydrationRuntime | undefined;
let hydrationClaimsDisabledDepth = 0;

/** Returns whether the current synchronous execution must avoid SSR DOM claims. */
export function areHydrationClaimsDisabled(): boolean {
  return hydrationClaimsDisabledDepth > 0;
}

/** Runs detached effect work without consuming the component's hydration queues. */
export function withHydrationClaimsDisabled<T>(callback: () => T): T {
  hydrationClaimsDisabledDepth++;

  try {
    return callback();
  } finally {
    hydrationClaimsDisabledDepth--;
  }
}

export function installHydrationRuntime(runtime: HydrationRuntime): void {
  hydrationRuntime = runtime;
}

export function isHydrationClaimActive(): boolean {
  return !areHydrationClaimsDisabled() && (hydrationRuntime?.isClaimActive() ?? false);
}

export function isHydrating(waitForLazy = true): boolean {
  return !areHydrationClaimsDisabled() && (hydrationRuntime?.isHydrating(waitForLazy) ?? false);
}

export function claimHydrationElement<T extends Element>(
  expectedTag?: string,
  expected?: Element,
): T | undefined {
  return areHydrationClaimsDisabled()
    ? undefined
    : hydrationRuntime?.claimElement<T>(expectedTag, expected);
}

export function claimHydrationText(expected?: Text): Text | undefined {
  return areHydrationClaimsDisabled() ? undefined : hydrationRuntime?.claimText(expected);
}

/** Whether static text should wait for ordered resolution inside a private scope. */
export function shouldDeferHydrationTextClaim(): boolean {
  return !areHydrationClaimsDisabled() && (hydrationRuntime?.shouldDeferTextClaim() ?? false);
}

/** Starts a rollback-capable hydration claim transaction when hydration is active. */
export function beginHydrationClaim(): object | undefined {
  return hydrationRuntime?.beginClaim();
}

/** Commits a hydration claim transaction after a successful speculative render. */
export function commitHydrationClaim(snapshot: object | undefined): void {
  hydrationRuntime?.commitClaim(snapshot);
}

/** Rolls back a suspended speculative render without consuming SSR nodes. */
export function rollbackHydrationClaim(snapshot: object | undefined): void {
  hydrationRuntime?.rollbackClaim(snapshot);
}

/** Start buffering diagnostics for a speculative hydration render. */
export function beginHydrationDiagnostics(): number | undefined {
  return hydrationRuntime?.beginDiagnostics();
}

/** Publish buffered diagnostics after a speculative hydration render succeeds. */
export function commitHydrationDiagnostics(transaction: number | undefined): void {
  if (transaction !== undefined) hydrationRuntime?.commitDiagnostics(transaction);
}

/** Discard buffered diagnostics after a speculative hydration render rolls back. */
export function rollbackHydrationDiagnostics(transaction: number | undefined): void {
  if (transaction !== undefined) hydrationRuntime?.rollbackDiagnostics(transaction);
}

export function isHydrationElementCompatible(
  node: Element | undefined,
  expectedTag: string,
  expectedNamespace: string,
): boolean {
  return !areHydrationClaimsDisabled() &&
    (hydrationRuntime?.isElementCompatible(node, expectedTag, expectedNamespace) ?? false);
}

export function synchronizeHydrationText(
  node: Text | undefined,
  expectedText: string,
): node is Text {
  return !areHydrationClaimsDisabled() &&
    (hydrationRuntime?.synchronizeText(node, expectedText) ?? false);
}

export function diagnoseHydrationAttribute(
  element: Element,
  name: string,
  expectedValue: string | null,
): void {
  if (!areHydrationClaimsDisabled()) {
    hydrationRuntime?.diagnoseAttribute(element, name, expectedValue);
  }
}

export function withServerRenderedLazy<T>(
  lazyID: string,
  callback: () => T,
): T {
  if (hydrationRuntime) {
    return hydrationRuntime.withServerRenderedLazy(lazyID, callback);
  }

  // Preserve the lazy component's dedicated owner even when there are no
  // server-rendered nodes to claim.
  const owner = createOwner(undefined, { identity: false });
  return runWithOwner(owner, callback);
}

export function getServerRenderedLazyRange(
  lazyID: string,
): ServerRenderedLazyRange | undefined {
  return hydrationRuntime?.getServerRenderedLazyRange(lazyID);
}

export function finishServerRenderedLazy(lazyID: string): void {
  hydrationRuntime?.finishServerRenderedLazy(lazyID);
}

/** Release an unfinished lazy hydration range when its Owner is disposed. */
export function discardServerRenderedLazy(lazyID: string): void {
  hydrationRuntime?.discardServerRenderedLazy(lazyID);
}

/** Release an unfinished private hydration scope when its Owner is disposed. */
export function discardServerRenderedHydrationScope(id: string): void {
  hydrationRuntime?.discardServerRenderedHydrationScope(id);
}

export function runAfterHydration(
  callback: () => unknown,
  waitForLazy = true,
): void {
  if (hydrationRuntime) {
    hydrationRuntime.runAfterHydration(callback, waitForLazy);
  } else {
    runWithOwner(getOwner(), callback);
  }
}

/** Run a JSX subtree with its own hydration claim queues. */
export function withServerRenderedHydrationScope<T>(
  id: string,
  owner: Owner,
  callback: () => T,
): T {
  if (hydrationRuntime) {
    return hydrationRuntime.withServerRenderedHydrationScope(id, owner, callback);
  }

  return runWithOwner(owner, callback);
}

/** Get the marker anchors for a JSX subtree's server-rendered hydration range. */
export function getServerRenderedHydrationScopeRange(
  id: string,
): ServerRenderedHydrationScopeRange | undefined {
  return hydrationRuntime?.getServerRenderedHydrationScopeRange(id);
}
