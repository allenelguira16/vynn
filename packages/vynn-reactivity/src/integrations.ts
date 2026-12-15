import type { Owner } from "./life-cycle/owner";
import {
  getOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "./life-cycle/owner-execution";

const REACTIVE_INTEGRATIONS_KEY = "vynn.reactivity.integrations";
const ACTIVE_COMPUTED_OWNER_RESOLVER_KEY =
  "vynn.reactivity.active-computed-owner-resolver";

function getReactiveIntegrations(): ReactiveIntegrations | undefined {
  return getOwnerExecutionScopeValue<ReactiveIntegrations>(
    REACTIVE_INTEGRATIONS_KEY,
  );
}

function getActiveComputedOwnerResolver():
  | (() => Owner | null | undefined)
  | undefined {
  return getOwnerExecutionScopeValue<() => Owner | null | undefined>(
    ACTIVE_COMPUTED_OWNER_RESOLVER_KEY,
  );
}

export type ReactiveResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

export type ReactiveIntegrations = {
  isServer: () => boolean;
  getAsyncResourceReadOwner: () => Owner | null;
  allocateAsyncResourceID: (owner?: Owner | null) => string | undefined;
  allocateAsyncResourceIDFor: (resource: object, owner?: Owner | null) => string | undefined;
  peekAsyncHydrationResourceID: (owner?: Owner | null) => string | undefined;
  hasAsyncResourceValue: (resourceID: string | undefined, owner?: Owner | null) => boolean;
  readAsyncResourceValue: <T = unknown>(
    resourceID: string | undefined,
    owner?: Owner | null,
  ) => ReactiveResourceValue<T>;
  writeAsyncResourceValue: (
    resourceID: string | undefined,
    value: unknown,
    owner?: Owner | null,
  ) => void;
  withAsyncHydrationProbe: <T>(callback: () => T) => T;
  createAsyncResourceScopeRunner: (
    resourceID: string | undefined,
    owner?: Owner | null,
  ) => <T>(callback: () => T) => T;
  runWithComputedOwnerScopes: <T>(
    owner: Owner | null,
    computation: object,
    callback: () => T,
  ) => T;
  setActiveComputedOwnerResolver: (
    resolver: (() => Owner | null | undefined) | undefined,
  ) => void;
  getAsyncBoundary: () => ((promise: Promise<unknown>) => void) | undefined;
  getErrorBoundary: (owner: Owner | null) => ((error: Error) => void) | undefined;
  areHydrationClaimsDisabled: () => boolean;
  withHydrationClaimsDisabled: <T>(callback: () => T) => T;
};

/**
 * Installs optional framework integrations without making the reactive package
 * depend on context, hydration, or renderer packages. The common signal graph
 * never calls these adapters while tracking or notifying dependencies.
 */
export function installReactiveIntegrations(next: ReactiveIntegrations): void {
  setOwnerExecutionScopeValue(REACTIVE_INTEGRATIONS_KEY, next);
  const resolver = getActiveComputedOwnerResolver();
  if (resolver) next.setActiveComputedOwnerResolver(resolver);
}

export function isReactiveServer(): boolean {
  return getReactiveIntegrations()?.isServer() ?? false;
}

export function getAsyncResourceReadOwner(): Owner | null {
  return getReactiveIntegrations()?.getAsyncResourceReadOwner() ?? null;
}

export function allocateAsyncResourceID(owner?: Owner | null): string | undefined {
  return getReactiveIntegrations()?.allocateAsyncResourceID(owner);
}

export function allocateAsyncResourceIDFor(
  resource: object,
  owner?: Owner | null,
): string | undefined {
  return getReactiveIntegrations()?.allocateAsyncResourceIDFor(resource, owner);
}

export function peekAsyncHydrationResourceID(owner?: Owner | null): string | undefined {
  return getReactiveIntegrations()?.peekAsyncHydrationResourceID(owner);
}

export function hasAsyncResourceValue(
  resourceID: string | undefined,
  owner?: Owner | null,
): boolean {
  return getReactiveIntegrations()?.hasAsyncResourceValue(resourceID, owner) ?? false;
}

export function readAsyncResourceValue<T = unknown>(
  resourceID: string | undefined,
  owner?: Owner | null,
): ReactiveResourceValue<T> {
  return getReactiveIntegrations()?.readAsyncResourceValue<T>(resourceID, owner) ?? {
    found: false,
    value: undefined,
  };
}

export function writeAsyncResourceValue(
  resourceID: string | undefined,
  value: unknown,
  owner?: Owner | null,
): void {
  getReactiveIntegrations()?.writeAsyncResourceValue(resourceID, value, owner);
}

export function withAsyncHydrationProbe<T>(callback: () => T): T {
  const integrations = getReactiveIntegrations();
  return integrations
    ? integrations.withAsyncHydrationProbe(callback)
    : callback();
}

export function createAsyncResourceScopeRunner(
  resourceID: string | undefined,
  owner?: Owner | null,
): <T>(callback: () => T) => T {
  return getReactiveIntegrations()?.createAsyncResourceScopeRunner(resourceID, owner) ??
    (callback => callback());
}

export function setActiveComputedOwnerResolver(
  resolver: (() => Owner | null | undefined) | undefined,
): void {
  setOwnerExecutionScopeValue(
    ACTIVE_COMPUTED_OWNER_RESOLVER_KEY,
    resolver,
  );
  getReactiveIntegrations()?.setActiveComputedOwnerResolver(resolver);
}

export function runWithComputedOwnerScopes<T>(
  owner: Owner | null,
  computation: object,
  callback: () => T,
): T {
  const integrations = getReactiveIntegrations();
  return integrations
    ? integrations.runWithComputedOwnerScopes(owner, computation, callback)
    : callback();
}

export function getReactiveAsyncBoundary():
  | ((promise: Promise<unknown>) => void)
  | undefined {
  return getReactiveIntegrations()?.getAsyncBoundary();
}

export function getReactiveErrorBoundary(
  owner: Owner | null,
): ((error: Error) => void) | undefined {
  return getReactiveIntegrations()?.getErrorBoundary(owner);
}

export function areReactiveHydrationClaimsDisabled(): boolean {
  return getReactiveIntegrations()?.areHydrationClaimsDisabled() ?? false;
}

export function withReactiveHydrationClaimsDisabled<T>(callback: () => T): T {
  const integrations = getReactiveIntegrations();
  return integrations
    ? integrations.withHydrationClaimsDisabled(callback)
    : callback();
}
