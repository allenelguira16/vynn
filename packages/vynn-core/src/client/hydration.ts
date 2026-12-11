import {
  EMPTY_TEXT_SSR_MARKER,
  INTERNAL_RANGE_END_MARKER,
  INTERNAL_RANGE_START_MARKER,
  HYDRATION_SCOPE_END_SSR_MARKER,
  HYDRATION_SCOPE_START_SSR_MARKER,
  LAZY_END_SSR_MARKER,
  LAZY_START_SSR_MARKER,
  PORTAL_END_SSR_MARKER,
  PORTAL_START_SSR_MARKER,
  RAW_HTML_SSR_ATTRIBUTE,
  TEXT_SSR_SEPARATOR,
} from "../const";

import {
  beginHydrationDiagnostics,
  commitHydrationDiagnostics,
  diagnoseHydrationAttribute,
  isHydrationElementCompatible,
  rollbackHydrationDiagnostics,
  synchronizeHydrationText,
} from "./hydration-diagnostics";
import {
  areHydrationClaimsDisabled,
  installHydrationRuntime,
} from "./hydration-runtime";
import { installDynamicTemplateHydration } from "../render/$template";

import { removeInternalRangeMarkers } from "../dom/internal-range";
import { getOwnerContext, setOwnerContext } from "../context/owner-context";
import {
  type Owner,
  type OwnerIdentityState,
  captureOwnerIdentityState,
  commitOwnerIdentityState,
  createOwner,
  getOwner,
  restoreOwnerIdentityState,
  runWithOwner,
} from "../life-cycle/owner";

let serverRenderedElements: Element[] = [];
let serverRenderedTexts: Text[] = [];
let serverRenderedLazy = new Map<string, LazyHydrationNodes>();
let serverRenderedScopes = new Map<string, LazyHydrationNodes>();
// Keep one context Owner per lazy slot so retries inherit providers without allocating Owners repeatedly.
const serverRenderedLazyOwners = new WeakMap<Owner, Map<string, Owner>>();
let pendingHydrationScopes = new Set<string>();

let hydrationElementIndex = 0;
let hydrationTextIndex = 0;
let claimedHydrationElements = new Set<Element>();
let serverRenderedElementScopes = new WeakMap<Element, LazyHydrationNodes | undefined>();
let claimedHydrationTexts = new Set<Text>();
let serverRenderedTextScopes = new WeakMap<Text, LazyHydrationNodes | undefined>();
let rootHydrationDepth = 0;
let hydrationClaimTransactionDepth = 0;
let activeHydrationDocument: Document | undefined;
let activeHydrationRoot: Node | undefined;
let hydrationMutationRoot: Node | undefined;

const LAZY_HYDRATION = Symbol("vynn.lazy-hydration");
const HYDRATION_SCOPE = Symbol("vynn.hydration-scope");

// Lazy boundaries discovered in the server-rendered HTML.
let pendingLazyHydration = new Set<string>();

type AfterHydrationTask = {
  callback: () => unknown;
  owner: Owner | null;
  waitForLazy: boolean;
};

type HydrationScopeSnapshot = {
  elementIndex: number;
  textIndex: number;
  hydrating: boolean;
  finished: boolean;
  elements: Element[];
  texts: Text[];
  start?: Text;
  end?: Text;
};

export type HydrationClaimSnapshot = {
  scope: LazyHydrationNodes | undefined;
  elementIndex: number;
  textIndex: number;
  claimedElements: Element[];
  claimedTexts: Text[];
  lazyEntries: Map<string, LazyHydrationNodes | undefined>;
  scopeEntries: Map<string, LazyHydrationNodes | undefined>;
  pendingLazy: Map<string, boolean>;
  pendingScopes: Map<string, boolean>;
  scopeSnapshots: Map<LazyHydrationNodes, HydrationScopeSnapshot>;
  mutationIndex: number;
  ownerIdentityState: OwnerIdentityState;
};

const afterHydrationTasks = new Set<AfterHydrationTask>();
const hydrationClaimTransactions: HydrationClaimSnapshot[] = [];
let hydrationMutationObserver: MutationObserver | undefined;
let hydrationMutationLog: MutationRecord[] = [];
let hydrationCheckScheduled = false;

function captureHydrationScope(scope: LazyHydrationNodes): HydrationScopeSnapshot {
  return {
    elementIndex: scope.elementIndex,
    textIndex: scope.textIndex,
    hydrating: scope.hydrating,
    finished: scope.finished,
    elements: scope.elements,
    texts: scope.texts,
    start: scope.start,
    end: scope.end,
  };
}

/** Journal the first state of a scope in every active transaction. */
function recordHydrationScope(scope: LazyHydrationNodes): void {
  for (const transaction of hydrationClaimTransactions) {
    if (!transaction.scopeSnapshots.has(scope)) {
      transaction.scopeSnapshots.set(scope, captureHydrationScope(scope));
    }
  }
}

function recordClaimedElement(node: Element): void {
  if (claimedHydrationElements.has(node)) return;
  for (const transaction of hydrationClaimTransactions) {
    transaction.claimedElements.push(node);
  }
  claimedHydrationElements.add(node);
}

function recordClaimedText(node: Text): void {
  if (claimedHydrationTexts.has(node)) return;
  for (const transaction of hydrationClaimTransactions) {
    transaction.claimedTexts.push(node);
  }
  claimedHydrationTexts.add(node);
}

function recordLazyEntry(id: string): void {
  for (const transaction of hydrationClaimTransactions) {
    if (!transaction.lazyEntries.has(id)) {
      transaction.lazyEntries.set(id, serverRenderedLazy.get(id));
    }
  }
}

function recordScopeEntry(id: string): void {
  for (const transaction of hydrationClaimTransactions) {
    if (!transaction.scopeEntries.has(id)) {
      transaction.scopeEntries.set(id, serverRenderedScopes.get(id));
    }
  }
}

function recordPendingLazy(id: string): void {
  for (const transaction of hydrationClaimTransactions) {
    if (!transaction.pendingLazy.has(id)) {
      transaction.pendingLazy.set(id, pendingLazyHydration.has(id));
    }
  }
}

function recordPendingScope(id: string): void {
  for (const transaction of hydrationClaimTransactions) {
    if (!transaction.pendingScopes.has(id)) {
      transaction.pendingScopes.set(id, pendingHydrationScopes.has(id));
    }
  }
}

function drainHydrationMutationRecords(): void {
  if (!hydrationMutationObserver) return;
  hydrationMutationLog.push(...hydrationMutationObserver.takeRecords());
}

function observeHydrationMutations(): void {
  if (
    hydrationMutationObserver ||
    typeof MutationObserver === "undefined" ||
    !(activeHydrationRoot ?? hydrationMutationRoot)
  ) return;

  const root = activeHydrationRoot ?? hydrationMutationRoot!;
  hydrationMutationObserver = new MutationObserver(() => undefined);
  hydrationMutationObserver.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    characterDataOldValue: true,
    attributes: true,
    attributeOldValue: true,
  });
}

function stopObservingHydrationMutations(): void {
  hydrationMutationObserver?.disconnect();
  hydrationMutationObserver = undefined;
  hydrationMutationLog = [];
}

export function withHydration(callback: () => void, root: Node) {
  installDynamicTemplateHydration();

  const previousDocument = activeHydrationDocument;
  const previousRoot = activeHydrationRoot;
  activeHydrationDocument =
    root.nodeType === Node.DOCUMENT_NODE ? (root as Document) : undefined;
  activeHydrationRoot = root;
  hydrationMutationRoot = root;

  claimedHydrationElements = new Set<Element>();
  serverRenderedElementScopes = new WeakMap<Element, LazyHydrationNodes | undefined>();
  claimedHydrationTexts = new Set<Text>();
  serverRenderedTextScopes = new WeakMap<Text, LazyHydrationNodes | undefined>();
  [serverRenderedElements, serverRenderedTexts, serverRenderedLazy, serverRenderedScopes] =
    getServerRenderedNodes(root);

  hydrationElementIndex = 0;
  hydrationTextIndex = 0;

  pendingLazyHydration = new Set(serverRenderedLazy.keys());
  pendingHydrationScopes = new Set(serverRenderedScopes.keys());

  rootHydrationDepth++;

  try {
    callback();
  } finally {
    rootHydrationDepth = Math.max(0, rootHydrationDepth - 1);
    activeHydrationDocument = previousDocument;
    activeHydrationRoot = previousRoot;
    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }
}

function hasUnclaimedHydrationNodes(): boolean {
  return (
    hydrationElementIndex < serverRenderedElements.length ||
    hydrationTextIndex < serverRenderedTexts.length
  );
}

/**
 * Drop the root claim queues once the initial pass has consumed every node.
 * Lazy ranges own separate queues and are released by finishIfClaimed().
 */
function releaseRootHydrationNodes(): void {
  if (
    rootHydrationDepth > 0 ||
    hydrationClaimTransactionDepth > 0 ||
    hasUnclaimedHydrationNodes()
  ) return;

  serverRenderedElements = [];
  serverRenderedTexts = [];
  hydrationElementIndex = 0;
  hydrationTextIndex = 0;

  // Claimed-node Sets are strong references. Keep them only while another
  // lazy/private range can still claim or roll back nodes from this hydration.
  if (pendingLazyHydration.size === 0 && pendingHydrationScopes.size === 0) {
    claimedHydrationElements.clear();
    claimedHydrationTexts.clear();
    hydrationMutationRoot = undefined;
  }
}

/**
 * Returns whether the current render belongs to an initial hydration pass.
 *
 * Lazy components use their own scope so unrelated pending lazy boundaries
 * cannot make later client-side updates look like hydration work.
 */
export function isHydrationClaimActive(): boolean {
  if (areHydrationClaimsDisabled()) return false;

  const identityScope = getOwnerContext<LazyHydrationNodes>(HYDRATION_SCOPE);
  if (identityScope) return identityScope.hydrating;

  const lazyScope = getOwnerContext<LazyHydrationNodes>(LAZY_HYDRATION);
  return lazyScope ? lazyScope.hydrating : rootHydrationDepth > 0;
}

/** Static text in a private scope must claim only when its position is traversed. */
export function shouldDeferHydrationTextClaim(): boolean {
  if (areHydrationClaimsDisabled()) return false;
  return getOwnerContext<LazyHydrationNodes>(HYDRATION_SCOPE)?.hydrating === true;
}

/**
 * Checks whether hydration is still in progress.
 *
 * waitForLazy = false:
 *   Wait for root DOM nodes and compiler-generated JSX hydration scopes.
 *
 * waitForLazy = true:
 *   Also wait for every discovered lazy boundary to finish hydration.
 */
export function isHydrating(waitForLazy = true): boolean {
  if (areHydrationClaimsDisabled()) return false;

  return (
    hasUnclaimedHydrationNodes() ||
    pendingHydrationScopes.size > 0 ||
    (waitForLazy && pendingLazyHydration.size > 0)
  );
}

export function runAfterHydration<T>(callback: () => T, waitForLazy = true): void {
  if (import.meta.env.SSR) return;

  const owner = getOwner();

  // The root pass can still be active after its final SSR node was claimed.
  // Client-only mounts must wait until withHydration() has fully exited.
  if (rootHydrationDepth === 0 && !isHydrating(waitForLazy)) {
    runWithOwner(owner, callback);
    return;
  }

  afterHydrationTasks.add({
    callback,
    owner,
    waitForLazy,
  });

  scheduleAfterHydrationCheck();
}

function scheduleAfterHydrationCheck(): void {
  if (hydrationCheckScheduled || afterHydrationTasks.size === 0) {
    return;
  }

  hydrationCheckScheduled = true;

  requestAnimationFrame(() => {
    hydrationCheckScheduled = false;

    for (const task of [...afterHydrationTasks]) {
      if (task.owner?.disposed) {
        afterHydrationTasks.delete(task);
        continue;
      }

      if (isHydrating(task.waitForLazy)) {
        continue;
      }

      afterHydrationTasks.delete(task);

      try {
        runWithOwner(task.owner, task.callback);
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  });
}

function finishIfClaimed(scope: LazyHydrationNodes): void {
  if (hydrationClaimTransactionDepth > 0) return;

  if (
    scope.id !== undefined &&
    scope.finished &&
    scope.elementIndex >= scope.elements.length &&
    scope.textIndex >= scope.texts.length
  ) {
    const id = scope.id;
    scope.hydrating = false;

    // The lazy Owner may remain alive for later reactive updates, but it no
    // longer needs to retain the server DOM through its hydration scope.
    scope.elements = [];
    scope.texts = [];
    scope.start = undefined;
    scope.end = undefined;

    pendingLazyHydration.delete(id);
    serverRenderedLazy.delete(id);
    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }
}

function finishHydrationScopeIfClaimed(scope: LazyHydrationNodes): void {
  if (hydrationClaimTransactionDepth > 0) return;

  if (
    scope.id !== undefined &&
    scope.finished &&
    scope.elementIndex >= scope.elements.length &&
    scope.textIndex >= scope.texts.length
  ) {
    const id = scope.id;
    scope.hydrating = false;
    scope.elements = [];
    scope.texts = [];
    scope.start = undefined;
    scope.end = undefined;

    pendingHydrationScopes.delete(id);
    serverRenderedScopes.delete(id);
    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }
}

/**
 * Executes one compiler-generated JSX subtree with the matching server range's
 * private claim queues. A missing range means the subtree had no SSR output,
 * so it must not consume nodes from the surrounding component.
 */
export function withServerRenderedHydrationScope<T>(
  id: string,
  owner: Owner,
  callback: () => T,
): T {
  const scope = serverRenderedScopes.get(id) ?? createLazyHydrationNodes(id, false);

  if (!serverRenderedScopes.has(id)) {
    scope.finished = true;
  }

  return runWithOwner(owner, () => {
    setOwnerContext(HYDRATION_SCOPE, scope);
    const result = callback();

    if (serverRenderedScopes.has(id)) {
      recordHydrationScope(scope);
      scope.finished = true;
      finishHydrationScopeIfClaimed(scope);
    }

    return result;
  });
}

/** Returns the preserved marker anchors for a compiler-generated JSX scope. */
export function getServerRenderedHydrationScopeRange(
  id: string,
): { start: Text; end: Text } | undefined {
  const scope = serverRenderedScopes.get(id);
  if (!scope?.start || !scope.end) return undefined;
  return { start: scope.start, end: scope.end };
}

/** Abandon an unfinished hydration scope whose rendered subtree was unmounted. */
export function discardServerRenderedHydrationScope(id: string): void {
  const scope = serverRenderedScopes.get(id);
  if (scope) {
    recordHydrationScope(scope);
    recordScopeEntry(id);
    scope.hydrating = false;
    scope.finished = true;
    scope.elements = [];
    scope.texts = [];
    scope.start = undefined;
    scope.end = undefined;
    serverRenderedScopes.delete(id);
  }

  recordPendingScope(id);
  pendingHydrationScopes.delete(id);
  releaseRootHydrationNodes();
  scheduleAfterHydrationCheck();
}

/**
 * Claims from the current lazy boundary when one is active. Lazy queues are
 * independent, so sibling boundaries can hydrate in whichever order their
 * dynamic imports resolve.
 */
export function claimHydrationElement<T extends Element>(
  expectedTag?: string,
  expected?: Element,
): T | undefined {
  if (areHydrationClaimsDisabled()) return undefined;

  const identityScope = getOwnerContext<LazyHydrationNodes>(HYDRATION_SCOPE);
  const lazyScope = getOwnerContext<LazyHydrationNodes>(LAZY_HYDRATION);
  const scope = identityScope ?? lazyScope;

  if (scope && !scope.hydrating) return undefined;
  if (scope) recordHydrationScope(scope);

  // Document shell elements are resolved directly. The root hydration queues
  // contain only application content from <body>, never <html>, <head>, or <body>.
  if (!scope && activeHydrationDocument && expectedTag) {
    const tag = expectedTag.toLowerCase();
    const shellElement =
      tag === "html"
        ? activeHydrationDocument.documentElement
        : tag === "head"
          ? activeHydrationDocument.head
          : tag === "body"
            ? activeHydrationDocument.body
            : undefined;

    if (shellElement) return shellElement as unknown as T;
  }

  const elements = scope ? scope.elements : serverRenderedElements;
  let claimed: Element | undefined;

  // Static templates are mapped against their actual server subtree. Claim
  // those exact nodes so eager child setup cannot shift the element cursor.
  if (
    expected &&
    serverRenderedElementScopes.has(expected) &&
    serverRenderedElementScopes.get(expected) === scope
  ) {
    claimed = expected;
    recordClaimedElement(expected);
  } else {
    let index = scope ? scope.elementIndex : hydrationElementIndex;

    while (index < elements.length && claimedHydrationElements.has(elements[index])) {
      index++;
    }

    claimed = elements[index];
    if (claimed) {
      recordClaimedElement(claimed);
      index++;
    }

    if (scope) scope.elementIndex = index;
    else hydrationElementIndex = index;
  }

  // Keep the cursor on the first unclaimed element, even when a static
  // template claims a later node directly.
  if (scope) {
    while (
      scope.elementIndex < elements.length &&
      claimedHydrationElements.has(elements[scope.elementIndex])
    ) {
      scope.elementIndex++;
    }

    if (identityScope) finishHydrationScopeIfClaimed(scope);
    else finishIfClaimed(scope);
  } else {
    while (
      hydrationElementIndex < elements.length &&
      claimedHydrationElements.has(elements[hydrationElementIndex])
    ) {
      hydrationElementIndex++;
    }

    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }

  return claimed as T | undefined;
}

export function claimHydrationText(expected?: Text): Text | undefined {
  if (areHydrationClaimsDisabled()) return undefined;

  const identityScope = getOwnerContext<LazyHydrationNodes>(HYDRATION_SCOPE);
  const lazyScope = getOwnerContext<LazyHydrationNodes>(LAZY_HYDRATION);
  const scope = identityScope ?? lazyScope;

  if (scope && !scope.hydrating) return undefined;
  if (scope) recordHydrationScope(scope);

  const texts = scope ? scope.texts : serverRenderedTexts;
  let claimed: Text | undefined;

  // Dynamic template hydration already mapped static descendants to their
  // exact server nodes. Claim that node directly instead of assuming template
  // evaluation order matches the server's document order.
  if (
    expected &&
    serverRenderedTextScopes.has(expected) &&
    serverRenderedTextScopes.get(expected) === scope
  ) {
    claimed = expected;
    recordClaimedText(expected);
  } else {
    let index = scope ? scope.textIndex : hydrationTextIndex;

    while (index < texts.length && claimedHydrationTexts.has(texts[index])) {
      index++;
    }

    claimed = texts[index];
    if (claimed) {
      recordClaimedText(claimed);
      index++;
    }

    if (scope) scope.textIndex = index;
    else hydrationTextIndex = index;
  }

  // A targeted claim may be ahead of the cursor. Keep the cursor at the first
  // still-unclaimed node so later dynamic text bindings consume the right one.
  if (scope) {
    while (
      scope.textIndex < texts.length &&
      claimedHydrationTexts.has(texts[scope.textIndex])
    ) {
      scope.textIndex++;
    }

    if (identityScope) finishHydrationScopeIfClaimed(scope);
    else finishIfClaimed(scope);
  } else {
    while (
      hydrationTextIndex < texts.length &&
      claimedHydrationTexts.has(texts[hydrationTextIndex])
    ) {
      hydrationTextIndex++;
    }

    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }

  return claimed;
}

export type ServerRenderedLazyRange = {
  start: Text;
  end: Text;
  nodes: Node[];
};

/**
 * Installs the matching server-rendered node queues on the lazy component
 * owner. The owner context survives deferred render effects and async retries.
 * If no SSR range exists, an empty scope prevents the component from consuming
 * unrelated root hydration nodes.
 */
export function withServerRenderedLazy<T>(lazyID: string, callback: () => T): T {
  const id = String(lazyID);
  let scope = serverRenderedLazy.get(id);

  if (!scope) {
    // A lazy component mounted by client-side navigation has no SSR range.
    // Give it an isolated, inactive scope instead of treating missing SSR
    // nodes as hydration mismatches.
    scope = createLazyHydrationNodes(id, rootHydrationDepth > 0);
    recordLazyEntry(id);
    serverRenderedLazy.set(id, scope);
  }

  // Keep this scope on a dedicated child of the lazy render slot Owner.
  // The parent link preserves Provider context, while the dedicated Owner
  // prevents the lazy hydration scope from leaking into sibling renders.
  const parent = getOwner();
  let owner: Owner;

  if (parent) {
    let owners = serverRenderedLazyOwners.get(parent);

    if (!owners) {
      owners = new Map<string, Owner>();
      serverRenderedLazyOwners.set(parent, owners);
    }

    owner = owners.get(id)!;

    if (!owner || owner.disposed) {
      owner = createOwner(parent, { identity: false });
      owners.set(id, owner);
    }
  } else {
    owner = createOwner(undefined, { identity: false });
  }

  return runWithOwner(owner, () => {
    // A lazy boundary nested inside a compiler scope owns its own hydration
    // queue. Mask the inherited outer scope; a scope created inside this lazy
    // Owner can still install a closer HYDRATION_SCOPE and take precedence.
    setOwnerContext(HYDRATION_SCOPE, undefined);
    setOwnerContext(LAZY_HYDRATION, scope);
    return callback();
  });
}

/** Capture only changed hydration state before a speculative render. */
export function beginHydrationClaim(): HydrationClaimSnapshot | undefined {
  if (!isHydrationClaimActive()) return undefined;

  drainHydrationMutationRecords();
  observeHydrationMutations();

  const scope =
    getOwnerContext<LazyHydrationNodes>(HYDRATION_SCOPE) ??
    getOwnerContext<LazyHydrationNodes>(LAZY_HYDRATION);

  const snapshot: HydrationClaimSnapshot = {
    scope,
    elementIndex: hydrationElementIndex,
    textIndex: hydrationTextIndex,
    claimedElements: [],
    claimedTexts: [],
    lazyEntries: new Map(),
    scopeEntries: new Map(),
    pendingLazy: new Map(),
    pendingScopes: new Map(),
    scopeSnapshots: new Map(),
    mutationIndex: hydrationMutationLog.length,
    ownerIdentityState: captureOwnerIdentityState(getOwner()),
  };

  hydrationClaimTransactions.push(snapshot);
  hydrationClaimTransactionDepth++;
  return snapshot;
}

/** Reverse a recorded sequence of DOM mutations in reverse order. */
function restoreHydrationDOM(records: readonly MutationRecord[]): void {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index]!;
    const target = record.target;

    if (record.type === "characterData" && target instanceof CharacterData) {
      target.data = record.oldValue ?? "";
      continue;
    }

    if (record.type === "attributes" && target instanceof Element && record.attributeName) {
      const name = record.attributeName;
      if (record.oldValue === null) target.removeAttribute(name);
      else target.setAttribute(name, record.oldValue);
      continue;
    }

    if (record.type !== "childList") continue;

    for (const added of Array.from(record.addedNodes)) {
      if (added.parentNode === target) target.removeChild(added);
    }

    let reference: Node | null =
      record.nextSibling?.parentNode === target ? record.nextSibling : null;

    if (!reference && record.previousSibling?.parentNode === target) {
      reference = record.previousSibling.nextSibling;
    }

    for (const removed of Array.from(record.removedNodes)) {
      target.insertBefore(removed, reference);
    }
  }
}

function assertHydrationTransactionOrder(snapshot: HydrationClaimSnapshot): void {
  if (hydrationClaimTransactions.at(-1) !== snapshot) {
    throw new Error("[Vynn]: Hydration claim transactions must finish in stack order.");
  }
}

function restoreHydrationMapEntries<K, V>(
  target: Map<K, V>,
  entries: Map<K, V | undefined>,
): void {
  for (const [key, value] of entries) {
    if (value === undefined) target.delete(key);
    else target.set(key, value);
  }
}

function restoreHydrationSetEntries(
  target: Set<string>,
  entries: Map<string, boolean>,
): void {
  for (const [value, wasPresent] of entries) {
    if (wasPresent) target.add(value);
    else target.delete(value);
  }
}

function closeHydrationMutationTransaction(snapshot: HydrationClaimSnapshot, rollback: boolean): void {
  drainHydrationMutationRecords();
  assertHydrationTransactionOrder(snapshot);

  if (rollback) {
    const mutations = hydrationMutationLog.slice(snapshot.mutationIndex);
    hydrationMutationObserver?.disconnect();
    hydrationMutationObserver = undefined;
    restoreHydrationDOM(mutations);
    hydrationMutationLog.length = snapshot.mutationIndex;
  }

  hydrationClaimTransactions.pop();
  hydrationClaimTransactionDepth = Math.max(0, hydrationClaimTransactionDepth - 1);

  if (hydrationClaimTransactionDepth > 0) {
    if (rollback) observeHydrationMutations();
    return;
  }

  stopObservingHydrationMutations();
}

/** Commit a successful speculative render and finalize any completed scopes. */
export function commitHydrationClaim(snapshot: HydrationClaimSnapshot | undefined): void {
  if (!snapshot) return;

  closeHydrationMutationTransaction(snapshot, false);
  commitOwnerIdentityState(snapshot.ownerIdentityState);
  if (hydrationClaimTransactionDepth > 0) return;

  for (const scope of serverRenderedLazy.values()) finishIfClaimed(scope);
  for (const scope of serverRenderedScopes.values()) finishHydrationScopeIfClaimed(scope);

  releaseRootHydrationNodes();
  scheduleAfterHydrationCheck();
}

/**
 * Roll back a suspended speculative render, restoring only the claim and DOM
 * changes made since this transaction began. Nested transactions share one
 * MutationObserver and retain independent rollback positions in its journal.
 */
export function rollbackHydrationClaim(snapshot: HydrationClaimSnapshot | undefined): void {
  if (!snapshot) return;

  drainHydrationMutationRecords();
  assertHydrationTransactionOrder(snapshot);

  const mutations = hydrationMutationLog.slice(snapshot.mutationIndex);
  hydrationMutationObserver?.disconnect();
  hydrationMutationObserver = undefined;
  restoreHydrationDOM(mutations);
  hydrationMutationLog.length = snapshot.mutationIndex;

  for (const node of snapshot.claimedElements) claimedHydrationElements.delete(node);
  for (const node of snapshot.claimedTexts) claimedHydrationTexts.delete(node);

  restoreHydrationMapEntries(serverRenderedLazy, snapshot.lazyEntries);
  restoreHydrationMapEntries(serverRenderedScopes, snapshot.scopeEntries);
  restoreHydrationSetEntries(pendingLazyHydration, snapshot.pendingLazy);
  restoreHydrationSetEntries(pendingHydrationScopes, snapshot.pendingScopes);

  for (const [scope, state] of snapshot.scopeSnapshots) {
    scope.elementIndex = state.elementIndex;
    scope.textIndex = state.textIndex;
    scope.hydrating = state.hydrating;
    scope.finished = state.finished;
    scope.elements = state.elements;
    scope.texts = state.texts;
    scope.start = state.start;
    scope.end = state.end;
  }

  hydrationElementIndex = snapshot.elementIndex;
  hydrationTextIndex = snapshot.textIndex;
  restoreOwnerIdentityState(snapshot.ownerIdentityState);

  hydrationClaimTransactions.pop();
  hydrationClaimTransactionDepth = Math.max(0, hydrationClaimTransactionDepth - 1);

  if (hydrationClaimTransactionDepth > 0) {
    observeHydrationMutations();
  } else {
    stopObservingHydrationMutations();
    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
  }
}

/**
 * Gets the original DOM range for a server-rendered lazy component.
 * Empty text anchors replace the temporary SSR comments and preserve the range.
 */
export function getServerRenderedLazyRange(
  lazyID: string,
): ServerRenderedLazyRange | undefined {
  const range = serverRenderedLazy.get(String(lazyID));

  if (!range?.start || !range.end) {
    return undefined;
  }

  const parent = range.start.parentNode;

  if (!parent || range.end.parentNode !== parent) {
    return undefined;
  }

  const nodes: Node[] = [];
  let node = range.start.nextSibling;

  while (node && node !== range.end) {
    nodes.push(node);
    node = node.nextSibling;
  }

  if (node !== range.end) {
    return undefined;
  }

  return {
    start: range.start,
    end: range.end,
    nodes,
  };
}

/**
 * Marks a lazy component complete after its initial client render. Later
 * reactive updates must no longer consume that boundary’s hydration queues.
 */
export function finishServerRenderedLazy(lazyID: string): void {
  const id = String(lazyID);
  const scope = serverRenderedLazy.get(id);

  if (!scope) {
    recordPendingLazy(id);
    pendingLazyHydration.delete(id);
    releaseRootHydrationNodes();
    scheduleAfterHydrationCheck();
    return;
  }

  recordHydrationScope(scope);
  scope.finished = true;
  finishIfClaimed(scope);
}

/** Abandon an unfinished lazy range when its component Owner is disposed. */
export function discardServerRenderedLazy(lazyID: string): void {
  const id = String(lazyID);
  const scope = serverRenderedLazy.get(id);

  if (scope) {
    recordHydrationScope(scope);
    recordLazyEntry(id);
    scope.hydrating = false;
    scope.finished = true;
    scope.elements = [];
    scope.texts = [];
    scope.start = undefined;
    scope.end = undefined;
    serverRenderedLazy.delete(id);
  }

  recordPendingLazy(id);
  pendingLazyHydration.delete(id);
  releaseRootHydrationNodes();
  scheduleAfterHydrationCheck();
}

function readLazyMarkerID(value: string, marker: string): string | undefined {
  const prefix = marker + ":";
  if (!value.startsWith(prefix)) return undefined;

  const id = value.slice(prefix.length);
  return id.length > 0 ? id : undefined;
}

type LazyHydrationNodes = {
  id?: string;
  elements: Element[];
  texts: Text[];
  elementIndex: number;
  textIndex: number;
  hydrating: boolean;
  finished: boolean;
  start?: Text;
  end?: Text;
};

function createLazyHydrationNodes(id?: string, hydrating = true): LazyHydrationNodes {
  return {
    id,
    elements: [],
    texts: [],
    elementIndex: 0,
    textIndex: 0,
    hydrating,
    finished: false,
  };
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function isTextNode(node: Node): node is Text {
  return node.nodeType === 3;
}

function isCommentNode(node: Node): node is Comment {
  return node.nodeType === 8;
}

function findInternalRangeEnd(start: Comment): Comment | undefined {
  let depth = 0;
  let sibling = start.nextSibling;

  while (sibling) {
    if (isCommentNode(sibling)) {
      if (sibling.data === INTERNAL_RANGE_START_MARKER) {
        depth++;
      } else if (sibling.data === INTERNAL_RANGE_END_MARKER) {
        if (depth === 0) return sibling;
        depth--;
      }
    }

    sibling = sibling.nextSibling;
  }

  return undefined;
}

function getServerRenderedNodes(root: Node) {
  const doms: Node[] = [];
  const lazy = new Map<string, LazyHydrationNodes>();
  const scopes = new Map<string, LazyHydrationNodes>();
  const boundaryStack: Array<{ kind: "lazy" | "scope"; id: string }> = [];
  function getOrCreateLazyNodes(id: string): LazyHydrationNodes {
    let nodes = lazy.get(id);

    if (!nodes) {
      nodes = createLazyHydrationNodes(id);
      lazy.set(id, nodes);
    }

    return nodes;
  }

  function getOrCreateScopeNodes(id: string): LazyHydrationNodes {
    let nodes = scopes.get(id);

    if (!nodes) {
      nodes = createLazyHydrationNodes(id);
      scopes.set(id, nodes);
    }

    return nodes;
  }

  function addNode(node: Node) {
    const activeBoundary = boundaryStack.at(-1);

    if (!activeBoundary) {
      doms.push(node);
      if (isElement(node)) serverRenderedElementScopes.set(node, undefined);
      if (isTextNode(node)) serverRenderedTextScopes.set(node, undefined);
      return;
    }

    const nodes =
      activeBoundary.kind === "scope"
        ? getOrCreateScopeNodes(activeBoundary.id)
        : getOrCreateLazyNodes(activeBoundary.id);

    if (isElement(node)) {
      nodes.elements.push(node);
      serverRenderedElementScopes.set(node, nodes);
    } else if (isTextNode(node)) {
      nodes.texts.push(node);
      serverRenderedTextScopes.set(node, nodes);
    }
  }

  function flattenNode(node: Node): Node | null {
    const nextSibling = node.nextSibling;

    if (isCommentNode(node) && node.data === INTERNAL_RANGE_START_MARKER) {
      const end = findInternalRangeEnd(node);

      if (!end) {
        throw new Error("[vynn] Unclosed internal SSR range during hydration.");
      }

      // Consume the internal range as one unit. Preserve the sibling after
      // its end before removing range markers and their managed contents.
      const afterRange = end.nextSibling;
      let current: Node | null = node.nextSibling;

      while (current) {
        const next: Node | null = current.nextSibling;

        if (
          isCommentNode(current) &&
          (current.data === INTERNAL_RANGE_START_MARKER ||
            current.data === INTERNAL_RANGE_END_MARKER)
        ) {
          current.parentNode?.removeChild(current);
        } else {
          removeInternalRangeMarkers(current);
        }

        if (current === end) break;
        current = next;
      }

      node.parentNode?.removeChild(node);
      end.parentNode?.removeChild(end);
      return afterRange;
    }

    if (isCommentNode(node) && node.data === INTERNAL_RANGE_END_MARKER) {
      node.parentNode?.removeChild(node);
      console.warn("[vynn] Unmatched internal SSR range end marker.");
      return nextSibling;
    }

    if (isElement(node) && node.hasAttribute(RAW_HTML_SSR_ATTRIBUTE)) {
      // Raw HTML is opaque to Vynn. Claim its host element, but do not add any
      // of its unmanaged descendants to the hydration queues.
      node.removeAttribute(RAW_HTML_SSR_ATTRIBUTE);
      addNode(node);
      return nextSibling;
    }

    if (isElement(node) && node.localName === "head") {
      // Claim the <head> element itself so it stays in the document template's
      // global element order. Its children are mapped directly by the template,
      // avoiding Vite-injected resources shifting body hydration claims.
      addNode(node);
      return nextSibling;
    }

    if (isCommentNode(node)) {
      const value = node.data;
      const portalStartPrefix = PORTAL_START_SSR_MARKER + ":";

      if (value.startsWith(portalStartPrefix)) {
        const portalID = value.slice(portalStartPrefix.length);
        const portalEndValue = PORTAL_END_SSR_MARKER + ":" + portalID;
        let portalEnd: Node | null = node.nextSibling;

        while (
          portalEnd &&
          (!isCommentNode(portalEnd) || portalEnd.data !== portalEndValue)
        ) {
          portalEnd = portalEnd.nextSibling;
        }

        if (!portalEnd) {
          throw new Error("[vynn] Unclosed Portal range during hydration: " + portalID);
        }

        // Portal content has its own client mount pass. Exclude the server
        // range from the root hydration queues so it cannot shift later claims.
        return portalEnd.nextSibling;
      }

      const hydrationScopeStartID = readLazyMarkerID(value, HYDRATION_SCOPE_START_SSR_MARKER);

      if (hydrationScopeStartID !== undefined) {
        const anchor = document.createTextNode("");
        node.parentNode?.replaceChild(anchor, node);
        getOrCreateScopeNodes(hydrationScopeStartID).start = anchor;
        boundaryStack.push({ kind: "scope", id: hydrationScopeStartID });
        return nextSibling;
      }

      const hydrationScopeEndID = readLazyMarkerID(value, HYDRATION_SCOPE_END_SSR_MARKER);

      if (hydrationScopeEndID !== undefined) {
        const anchor = document.createTextNode("");
        node.parentNode?.replaceChild(anchor, node);
        getOrCreateScopeNodes(hydrationScopeEndID).end = anchor;

        let index = -1;
        for (let cursor = boundaryStack.length - 1; cursor >= 0; cursor--) {
          const entry = boundaryStack[cursor];
          if (entry.kind === "scope" && entry.id === hydrationScopeEndID) {
            index = cursor;
            break;
          }
        }
        if (index !== -1) boundaryStack.splice(index);
        else console.warn(`[vynn] Unmatched hydration scope end marker: ${value}`);

        return nextSibling;
      }

      const startID = readLazyMarkerID(value, LAZY_START_SSR_MARKER);

      if (startID !== undefined) {
        const id = startID;
        const anchor = document.createTextNode("");

        node.parentNode?.replaceChild(anchor, node);

        getOrCreateLazyNodes(id).start = anchor;
        boundaryStack.push({ kind: "lazy", id });
        return nextSibling;
      }

      const endID = readLazyMarkerID(value, LAZY_END_SSR_MARKER);

      if (endID !== undefined) {
        const id = endID;
        const anchor = document.createTextNode("");

        node.parentNode?.replaceChild(anchor, node);

        getOrCreateLazyNodes(id).end = anchor;

        let index = -1;
        for (let cursor = boundaryStack.length - 1; cursor >= 0; cursor--) {
          const entry = boundaryStack[cursor];
          if (entry.kind === "lazy" && entry.id === id) {
            index = cursor;
            break;
          }
        }

        if (index !== -1) {
          boundaryStack.splice(index);
        } else {
          console.warn(`[vynn] Unmatched lazy boundary end marker: ${value}`);
        }

        return nextSibling;
      }

      if (value === EMPTY_TEXT_SSR_MARKER) {
        const empty = document.createTextNode("");

        node.parentNode?.replaceChild(empty, node);
        addNode(empty);
        return nextSibling;
      }

      if (value === TEXT_SSR_SEPARATOR) {
        node.parentNode?.removeChild(node);
        return nextSibling;
      }
    }

    if (isElement(node) || isTextNode(node)) {
      addNode(node);
    }

    // Walk sibling links directly. Reading childNodes creates and caches a
    // live NodeList for every node visited by this scanner in Chromium.
    let child: Node | null = node.firstChild;
    while (child) {
      child = flattenNode(child);
    }

    return nextSibling;
  }

  const hydrationContainer =
    root.nodeType === Node.DOCUMENT_NODE
      ? (root as Document).body ?? (root as Document).documentElement ?? root
      : root;
  let child: Node | null = hydrationContainer.firstChild;
  while (child) {
    child = flattenNode(child);
  }

  return [doms.filter(isElement), doms.filter(isTextNode), lazy, scopes] as const;
}

// Make the real implementation available only to bundles that include the
// hydration entrypoint. Ordinary client rendering imports the lightweight bridge.
installHydrationRuntime({
  isClaimActive: isHydrationClaimActive,
  isHydrating,
  shouldDeferTextClaim: shouldDeferHydrationTextClaim,
  claimElement: <T extends Element>(expectedTag?: string, expected?: Element) =>
    claimHydrationElement<T>(expectedTag, expected),
  claimText: claimHydrationText,
  beginClaim: () => beginHydrationClaim(),
  commitClaim: (snapshot) => commitHydrationClaim(snapshot as HydrationClaimSnapshot | undefined),
  rollbackClaim: (snapshot) => rollbackHydrationClaim(snapshot as HydrationClaimSnapshot | undefined),
  beginDiagnostics: beginHydrationDiagnostics,
  commitDiagnostics: (transaction) => {
    if (transaction !== undefined) commitHydrationDiagnostics(transaction);
  },
  rollbackDiagnostics: (transaction) => {
    if (transaction !== undefined) rollbackHydrationDiagnostics(transaction);
  },
  isElementCompatible: isHydrationElementCompatible,
  synchronizeText: synchronizeHydrationText,
  diagnoseAttribute: diagnoseHydrationAttribute,
  withServerRenderedLazy,
  getServerRenderedLazyRange,
  withServerRenderedHydrationScope,
  getServerRenderedHydrationScopeRange,
  finishServerRenderedLazy,
  discardServerRenderedLazy,
  discardServerRenderedHydrationScope,
  runAfterHydration,
});
