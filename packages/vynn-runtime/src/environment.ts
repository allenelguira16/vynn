import {
  getOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "@vynn/reactivity/internal/owner-execution";

const RUNTIME_SERVER_RESOLVER_KEY = "vynn.runtime.is-server-resolver";

/** Install the build/runtime environment without coupling runtime to Vite or DOM. */
export function setRuntimeServerResolver(
  resolver: (() => boolean) | undefined,
): void {
  setOwnerExecutionScopeValue(RUNTIME_SERVER_RESOLVER_KEY, resolver);
}

/** Resolve SSR mode lazily; default to the absence of a browser environment. */
export function isRuntimeServer(): boolean {
  const resolver = getOwnerExecutionScopeValue<(() => boolean) | undefined>(
    RUNTIME_SERVER_RESOLVER_KEY,
  );
  return resolver ? resolver() : typeof (globalThis as typeof globalThis & { window?: unknown }).window === "undefined";
}
