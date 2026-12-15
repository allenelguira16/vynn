import type { Owner } from "./life-cycle/owner";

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

let integrations: ReactiveIntegrations | undefined;
let activeComputedOwnerResolver: (() => Owner | null | undefined) | undefined;

/**
 * Installs optional framework integrations without making the reactive package
 * depend on context, hydration, or renderer packages. The common signal graph
 * never calls these adapters while tracking or notifying dependencies.
 */
export function installReactiveIntegrations(next: ReactiveIntegrations): void {
  integrations = next;
  if (activeComputedOwnerResolver) {
    next.setActiveComputedOwnerResolver(activeComputedOwnerResolver);
  }
}

export function isReactiveServer(): boolean {
  return integrations?.isServer() ?? false;
}

export function getAsyncResourceReadOwner(): Owner | null {
  return integrations?.getAsyncResourceReadOwner() ?? null;
}

export function allocateAsyncResourceID(owner?: Owner | null): string | undefined {
  return integrations?.allocateAsyncResourceID(owner);
}

export function allocateAsyncResourceIDFor(
  resource: object,
  owner?: Owner | null,
): string | undefined {
  return integrations?.allocateAsyncResourceIDFor(resource, owner);
}

export function peekAsyncHydrationResourceID(owner?: Owner | null): string | undefined {
  return integrations?.peekAsyncHydrationResourceID(owner);
}

export function hasAsyncResourceValue(
  resourceID: string | undefined,
  owner?: Owner | null,
): boolean {
  return integrations?.hasAsyncResourceValue(resourceID, owner) ?? false;
}

export function readAsyncResourceValue<T = unknown>(
  resourceID: string | undefined,
  owner?: Owner | null,
): ReactiveResourceValue<T> {
  return integrations?.readAsyncResourceValue<T>(resourceID, owner) ?? {
    found: false,
    value: undefined,
  };
}

export function writeAsyncResourceValue(
  resourceID: string | undefined,
  value: unknown,
  owner?: Owner | null,
): void {
  integrations?.writeAsyncResourceValue(resourceID, value, owner);
}

export function withAsyncHydrationProbe<T>(callback: () => T): T {
  return integrations
    ? integrations.withAsyncHydrationProbe(callback)
    : callback();
}

export function createAsyncResourceScopeRunner(
  resourceID: string | undefined,
  owner?: Owner | null,
): <T>(callback: () => T) => T {
  return integrations?.createAsyncResourceScopeRunner(resourceID, owner) ??
    (callback => callback());
}

export function setActiveComputedOwnerResolver(
  resolver: (() => Owner | null | undefined) | undefined,
): void {
  activeComputedOwnerResolver = resolver;
  integrations?.setActiveComputedOwnerResolver(resolver);
}

export function runWithComputedOwnerScopes<T>(
  owner: Owner | null,
  computation: object,
  callback: () => T,
): T {
  return integrations
    ? integrations.runWithComputedOwnerScopes(owner, computation, callback)
    : callback();
}

export function getReactiveAsyncBoundary():
  | ((promise: Promise<unknown>) => void)
  | undefined {
  return integrations?.getAsyncBoundary();
}

export function getReactiveErrorBoundary(
  owner: Owner | null,
): ((error: Error) => void) | undefined {
  return integrations?.getErrorBoundary(owner);
}

export function areReactiveHydrationClaimsDisabled(): boolean {
  return integrations?.areHydrationClaimsDisabled() ?? false;
}

export function withReactiveHydrationClaimsDisabled<T>(callback: () => T): T {
  return integrations
    ? integrations.withHydrationClaimsDisabled(callback)
    : callback();
}
