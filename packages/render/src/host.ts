import type { Owner } from "@vynn/reactivity";
import { getOwner, runWithOwner } from "@vynn/reactivity";
import {
  createContextKey,
  createResourceScopeRunner,
  getOwnerContext,
  getOwnerContextMap,
  withResourceRuntime,
  type ResourceRuntimeAdapter,
} from "@vynn/reactivity/internal";

export type RenderNode = object;
export type RenderElement = RenderNode;
export type RenderTemplate = object;
export type RenderNodeKind = "element" | "text" | "comment" | "fragment" | "other";

export type Renderable =
  | null
  | undefined
  | boolean
  | string
  | number
  | RenderNode
  | (() => Renderable)
  | readonly Renderable[];

export type RenderEventHandler = (event: unknown) => void;
export type HydrationPlacement = "current" | "after";

export interface RenderNodeOperations {
  isNode(value: unknown): value is RenderNode;
  kind(node: RenderNode): RenderNodeKind;
  createElement(tagName: string, namespace: string): RenderElement;
  createText(value: string): RenderNode;
  createComment(value: string): RenderNode;
  createFragment(): RenderNode;
  parent(node: RenderNode): RenderNode | null;
  firstChild(node: RenderNode): RenderNode | null;
  nextSibling(node: RenderNode): RenderNode | null;
  insertBefore(parent: RenderNode, child: RenderNode, before: RenderNode | null): void;
  remove(node: RenderNode): void;
  text(node: RenderNode): string;
  /** Return comment data for a comment node, or null for other node kinds. */
  commentData?(node: RenderNode): string | null;
  setText(node: RenderNode, value: string): void;
  elementName(element: RenderElement): string;
  namespace(node: RenderNode): string | null;
}

export interface RenderTemplateOperations {
  createStatic(markup: string, namespace: string): () => RenderElement;
  createDynamic(markup: string, namespace: string): () => RenderElement;
  child(parent: RenderElement): RenderNode;
  sibling(node: RenderNode, count: number): RenderNode;
  claimAnchor(parent: RenderElement, id: string): RenderNode;
  finish(root: RenderElement): void;
}

export interface RenderAttributeOperations {
  hasRawHTMLContent(element: RenderElement): boolean;
  setAttribute(element: RenderElement, name: string, value: string): void;
  removeAttribute(element: RenderElement, name: string): void;
  setProperty(element: RenderElement, name: string, value: unknown): void;
}

export interface RenderEventOperations {
  listen(
    element: RenderElement,
    eventName: string,
    handler: RenderEventHandler,
    capture?: boolean,
  ): () => void;
}

export interface RenderNamespaceOperations {
  current(): string;
  element(tagName: string): string;
  child(parentNamespace: string | null, parentTag: string, childTag?: string): string;
  with<T>(namespace: string, callback: () => T): T;
}

export interface RenderLifecycleOperations {
  isHydrating(): boolean;
  afterHydration(callback: () => void, placement?: HydrationPlacement): void;
}

export type HydrationRenderScope = object;

export interface RenderHydrationOperations {
  isActive(): boolean;
  begin(root: RenderNode): void;
  withSlot<T>(anchor: RenderNode, callback: () => T): T;
  /** Capture a claim scope so a pending render effect can resume after the root pass. */
  captureScope(): HydrationRenderScope | undefined;
  /** Re-enter a previously captured claim scope for a later render attempt. */
  withScope<T>(scope: HydrationRenderScope | undefined, callback: () => T): T;
  /** Release a captured scope after its first successful hydration attempt. */
  releaseScope(scope: HydrationRenderScope | undefined): void;
  /** Capture the active claim cursor and return a rollback for a suspended render attempt. */
  beginAttempt(): () => void;
  /** Hydrate one independently-resolved lazy component inside its SSR range. */
  withLazyRange<T>(id: string, callback: () => T): T;
  finish(): void;
}

export type InitialAsyncContent = {
  owner: Owner;
  nodes: readonly RenderNode[];
};

export interface RenderAsyncBoundaryOperations {
  createBoundary(
    fallback: readonly RenderNode[],
    children: () => RenderNode[],
    promises: readonly Promise<unknown>[],
    fallbackOwner?: Owner,
    suspense?: boolean,
    renderErrorFallback?: (error: unknown) => readonly RenderNode[] | undefined,
    initialContent?: InitialAsyncContent,
  ): RenderNode;
}

export interface RenderServerOperations {
  registerModule(moduleId: string): void;
}

/**
 * Platform contract consumed by renderer-neutral primitives.
 * Concrete implementations are provided by @vynn/client and @vynn/server.
 */
export interface RenderHost {
  readonly platform: "client" | "server";
  readonly resources?: ResourceRuntimeAdapter;
  readonly nodes: RenderNodeOperations;
  readonly templates: RenderTemplateOperations;
  readonly attributes: RenderAttributeOperations;
  readonly events: RenderEventOperations;
  readonly namespace: RenderNamespaceOperations;
  readonly lifecycle: RenderLifecycleOperations;
  readonly hydration?: RenderHydrationOperations;
  readonly async?: RenderAsyncBoundaryOperations;
  readonly server?: RenderServerOperations;
  resolveChildren(callback: () => unknown): RenderNode[];
}

const RENDER_HOST_CONTEXT = createContextKey<RenderHost>("vynn.render.host");

type OwnerResourceScope = { id: string; next: number };

// Resource identity is render-local metadata. It deliberately does not live on
// Owner objects or in the reactive graph.
const ownerResourceScopes = new WeakMap<Owner, OwnerResourceScope>();

function getOwnerScopeState(owner: Owner): OwnerResourceScope {
  const known = ownerResourceScopes.get(owner);
  if (known) return known;

  let state: OwnerResourceScope;
  if (!owner.parent) {
    state = { id: "0", next: 0 };
  } else {
    const parent = getOwnerScopeState(owner.parent);
    state = {
      id: `${parent.id}.${(parent.next++).toString(36)}`,
      next: 0,
    };
  }

  ownerResourceScopes.set(owner, state);
  return state;
}

/** Return an Owner's stable resource prefix, assigning one on first use. */
export function getRenderOwnerResourceScope(owner: Owner): string;
/** Allocate a deterministic child scope beneath an Owner (e.g. component invocation). */
export function getRenderOwnerResourceScope(owner: Owner, allocateChild: true): string;
export function getRenderOwnerResourceScope(
  owner: Owner,
  allocateChild = false,
): string {
  const state = getOwnerScopeState(owner);
  return allocateChild
    ? `${state.id}.${(state.next++).toString(36)}`
    : state.id;
}

type RenderAttempt = {
  occurrences: WeakMap<Owner, WeakMap<object, number>>;
};

let activeRenderAttempt: RenderAttempt | undefined;

const invocationIDs = new WeakMap<Owner, WeakMap<object, string[]>>();
const externalInvocationCounts = new WeakMap<Owner, WeakMap<object, number>>();

/**
 * Re-enter one render pass with deterministic component-invocation ordinals.
 * Suspended Await children use this on every retry so each lazy instance
 * receives the same structural ID as it did during the initial attempt.
 */
export function withRenderAttempt<Value>(owner: Owner, callback: () => Value): Value {
  const previous = activeRenderAttempt;
  activeRenderAttempt = { occurrences: new WeakMap() };
  try {
    return runWithOwner(owner, callback);
  } finally {
    activeRenderAttempt = previous;
  }
}

/** Allocate a stable ID for this token and occurrence within the current render pass. */
export function getRenderInvocationID(token: object, stablePrefix?: string): string {
  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/render]: A render invocation ID requires an active Owner.");
  }

  let occurrence: number;
  const activeAttempt = activeRenderAttempt;
  if (activeAttempt) {
    // Component invocations may execute under nested Owners created by
    // renderer/router primitives. Keep per-Owner counters inside the active
    // pass so suspensions and retries reproduce the same invocation ordinals.
    let ownerOccurrences = activeAttempt.occurrences.get(owner);
    if (!ownerOccurrences) {
      ownerOccurrences = new WeakMap();
      activeAttempt.occurrences.set(owner, ownerOccurrences);
    }
    occurrence = ownerOccurrences.get(token) ?? 0;
    ownerOccurrences.set(token, occurrence + 1);
  } else {
    let counts = externalInvocationCounts.get(owner);
    if (!counts) {
      counts = new WeakMap();
      externalInvocationCounts.set(owner, counts);
    }
    occurrence = counts.get(token) ?? 0;
    counts.set(token, occurrence + 1);
  }

  if (typeof window !== "undefined") {
    const debug = (window as Window & {
      __vynnE2EDebug?: {
        renderInvocations: Array<{
          modulePrefix: string | undefined;
          occurrence: number;
          ownerScope: string;
          hasActiveAttempt: boolean;
          ownerMatchesAttempt: boolean;
        }>;
      };
    }).__vynnE2EDebug;
    debug?.renderInvocations.push({
      modulePrefix: stablePrefix,
      occurrence,
      ownerScope: getRenderOwnerResourceScope(owner),
      hasActiveAttempt: activeAttempt !== undefined,
      ownerMatchesAttempt: activeAttempt?.owner === owner,
    });
  }

  // Lazy-loaded modules need a resource identity that survives different
  // server/client Owner trees. The ordinal separates repeated uses of one
  // lazy declaration within a render attempt.
  if (stablePrefix !== undefined) {
    return `${stablePrefix}:${occurrence.toString(36)}`;
  }

  let ownerInvocations = invocationIDs.get(owner);
  if (!ownerInvocations) {
    ownerInvocations = new WeakMap();
    invocationIDs.set(owner, ownerInvocations);
  }

  let ids = ownerInvocations.get(token);
  if (!ids) {
    ids = [];
    ownerInvocations.set(token, ids);
  }

  if (ids[occurrence] === undefined) {
    ids[occurrence] = getRenderOwnerResourceScope(owner, true);
  }

  return ids[occurrence]!;
}

/**
 * Temporarily assign a stable resource identity to an Owner while rendering
 * a lazy module. Compiled wrappers allocate their child scopes from this ID,
 * independent of intermediate Owners created during hydration.
 */
export function withRenderOwnerResourceScope<Value>(
  owner: Owner,
  id: string,
  callback: () => Value,
): Value {
  const previous = ownerResourceScopes.get(owner);
  ownerResourceScopes.set(owner, { id, next: 0 });
  try {
    return callback();
  } finally {
    if (previous) ownerResourceScopes.set(owner, previous);
    else ownerResourceScopes.delete(owner);
  }
}

/** Create a runner that re-enters this range/component's resource scope. */
export function createRenderResourceScopeRunner(
  id: string,
): <Value>(callback: () => Value) => Value {
  const host = getRenderHost();
  return createResourceScopeRunner(id, host.resources);
}

/**
 * Installs a platform host on a root Owner. The host remains in the Owner
 * context for that Owner's lifetime; there is no module-level active host.
 */
export function withRenderHost<T>(
  owner: Owner,
  host: RenderHost,
  callback: () => T,
): T {
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/render]: Cannot install a host on a disposing Owner.");
  }

  const context = getOwnerContextMap(owner);
  const previous = context.get(RENDER_HOST_CONTEXT);
  if (previous !== undefined && previous !== host) {
    throw new Error("[vynn/render]: A render root Owner cannot be rebound to a different host.");
  }

  context.set(RENDER_HOST_CONTEXT, host);
  getOwnerScopeState(owner);

  const invoke = () => runWithOwner(owner, callback);
  return host.resources ? withResourceRuntime(host.resources, invoke) : invoke();
}

export function getRenderHost(): RenderHost {
  const host = getOwnerContext<RenderHost>(RENDER_HOST_CONTEXT);
  if (!host) {
    throw new Error("[vynn/render]: No RenderHost is installed for the active Owner.");
  }
  return host;
}
