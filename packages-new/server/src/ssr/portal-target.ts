import {
  allocateOwnerIdentityID,
  getOwner,
  getOwnerContext,
  setRootOwnerContext
} from "@vynn-new/reactivity";

const SSR_PORTAL_TARGET = Symbol.for("vynn.ssr.portal-target");

export interface SSRPortalTarget {
  readonly [SSR_PORTAL_TARGET]: true;
  readonly id: string;
}

/** Creates the server-side ref value used by a Portal mount target. */
export function createSSRPortalTarget(): SSRPortalTarget {
  const id = allocateOwnerIdentityID(getOwner());
  if (id === undefined) {
    throw new Error("[Vynn] SSR Portal targets require an active render scope.");
  }
  return Object.freeze({ [SSR_PORTAL_TARGET]: true as const, id });
}

export function isSSRPortalTarget(value: unknown): value is SSRPortalTarget {
  return typeof value === "object" &&
    value !== null &&
    (value as SSRPortalTarget)[SSR_PORTAL_TARGET] === true &&
    typeof (value as SSRPortalTarget).id === "string";
}

const SSR_PORTAL_STATE = Symbol("vynn.ssr.portal-state");

interface SSRPortalState {
  used: boolean;
  bootstrapEmitted: boolean;
}

/** Mark a Portal in this request and return whether its bootstrap is still needed. */
export function registerSSRPortal(): boolean {
  if (!getOwner()) {
    throw new Error("[Vynn] SSR Portal registration requires an active Owner.");
  }

  let state = getOwnerContext<SSRPortalState>(SSR_PORTAL_STATE);
  if (!state) {
    state = { used: false, bootstrapEmitted: false };
    setRootOwnerContext(SSR_PORTAL_STATE, state);
  }
  state.used = true;
  if (state.bootstrapEmitted) return false;
  state.bootstrapEmitted = true;
  return true;
}

/** Whether the current SSR root rendered at least one Portal. */
export function hasSSRPortals(): boolean {
  return getOwnerContext<SSRPortalState>(SSR_PORTAL_STATE)?.used ?? false;
}
