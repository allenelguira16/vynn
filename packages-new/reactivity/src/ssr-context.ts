import {
  getOwner,
  getOwnerContext,
  runWithOwner,
  setOwnerContext,
  type Owner
} from "./runtime.js";

export type SSRResponseMetadata = {
  readonly status?: number;
  readonly headers: ReadonlyArray<readonly [string, string]>;
};

type SSRRuntimeContext = {
  readonly signal?: AbortSignal;
  readonly preflights: Promise<unknown>[];
  status?: number;
  readonly headers: Map<string, string>;
};

const SSR_RUNTIME_CONTEXT = Symbol.for("vynn.ssr-runtime-context.v1");

function getRootOwner(owner: Owner | null | undefined): Owner | null {
  let current = owner ?? null;
  while (current?.parent) current = current.parent;
  return current;
}

function getContext(owner: Owner | null | undefined, create: boolean): SSRRuntimeContext | undefined {
  const root = getRootOwner(owner);
  if (!root) return undefined;
  const current = runWithOwner(root, () => getOwnerContext<SSRRuntimeContext>(SSR_RUNTIME_CONTEXT));
  if (current || !create) return current;
  const next: SSRRuntimeContext = {
    preflights: [],
    headers: new Map()
  };
  runWithOwner(root, () => setOwnerContext(SSR_RUNTIME_CONTEXT, next));
  return next;
}

/** Initializes request-scoped SSR integration state on the render root Owner. */
export function initializeSSRRequestContext(owner: Owner, signal?: AbortSignal): void {
  const root = getRootOwner(owner);
  if (!root) throw new Error("[Vynn] SSR request context requires a root Owner.");
  const context: SSRRuntimeContext = {
    signal,
    preflights: [],
    headers: new Map()
  };
  runWithOwner(root, () => setOwnerContext(SSR_RUNTIME_CONTEXT, context));
}

/** Returns the incoming request's abort signal for the active SSR route preparation. */
export function getSSRRequestSignal(owner: Owner | null = getOwner()): AbortSignal | undefined {
  return getContext(owner, false)?.signal;
}

/** Registers async route preparation that must finish before the SSR shell is emitted. */
export function registerSSRPreflight(
  preflight: Promise<unknown>,
  owner: Owner | null = getOwner()
): void {
  if (!owner) throw new Error("[Vynn] SSR preflight registration requires an active Owner.");
  const context = getContext(owner, true)!;
  context.preflights.push(preflight);
}

/** Waits for all preflights, including any registered by another preflight. */
export async function getSSRPreflight(owner: Owner): Promise<void> {
  const context = getContext(owner, false);
  if (!context) return;
  let consumed = 0;
  while (consumed < context.preflights.length) {
    const pending = context.preflights.slice(consumed);
    consumed = context.preflights.length;
    await Promise.all(pending);
  }
}

/** Sets the response status produced during route preflight. */
export function setSSRResponseStatus(
  status: number,
  owner: Owner | null = getOwner()
): void {
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RangeError("[Vynn] SSR response status must be an integer between 200 and 599.");
  }
  const context = getContext(owner, true);
  if (!context) return;
  context.status = status;
}

/** Adds or replaces a request-scoped response header produced during route preflight. */
export function setSSRResponseHeader(
  name: string,
  value: string,
  owner: Owner | null = getOwner()
): void {
  if (!name || /[\r\n:]/.test(name) || /[\r\n]/.test(value)) {
    throw new TypeError("[Vynn] Invalid SSR response header.");
  }
  const context = getContext(owner, true);
  if (!context) return;
  const existing = [...context.headers.keys()].find(key => key.toLowerCase() === name.toLowerCase());
  if (existing) context.headers.delete(existing);
  context.headers.set(name, value);
}

/** Returns an immutable snapshot of response metadata after route preflight. */
export function getSSRResponseMetadata(owner: Owner): SSRResponseMetadata {
  const context = getContext(owner, false);
  return {
    ...(context?.status !== undefined ? { status: context.status } : {}),
    headers: context ? [...context.headers.entries()] : []
  };
}
