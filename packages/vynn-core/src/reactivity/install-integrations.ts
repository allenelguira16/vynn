import { installReactiveIntegrations } from "@vynn/reactivity";
import { areHydrationClaimsDisabled, withHydrationClaimsDisabled } from "../client/hydration-runtime";
import { runWithOwner } from "../life-cycle/owner";
import { getAsyncBoundary, getErrorBoundary, runWithComputedOwnerScopes, setActiveComputedOwnerResolver, setRuntimeServerResolver } from "@vynn/runtime";
import {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  createAsyncResourceScopeRunner,
  getAsyncResourceReadOwner,
  hasAsyncResourceValue,
  peekAsyncHydrationResourceID,
  readAsyncResourceValue,
  withAsyncHydrationProbe,
  writeAsyncResourceValue,
} from "../resource/registry";

/**
 * Explicitly installs the Vynn framework services consumed by @vynn/reactivity.
 * Called by public and direct-import entry points rather than relying on an
 * import-only side effect, which bundlers may legally remove.
 */
export function installRuntimeIntegrations(): void {
  setRuntimeServerResolver(() => import.meta.env.SSR);
  installReactiveIntegrations({
    isServer: () => import.meta.env.SSR,
    getAsyncResourceReadOwner,
    allocateAsyncResourceID,
    allocateAsyncResourceIDFor,
    peekAsyncHydrationResourceID,
    hasAsyncResourceValue,
    readAsyncResourceValue,
    writeAsyncResourceValue,
    withAsyncHydrationProbe,
    createAsyncResourceScopeRunner,
    runWithComputedOwnerScopes: (owner, computation, callback) =>
      runWithComputedOwnerScopes(
        owner,
        computation as Parameters<typeof runWithComputedOwnerScopes>[1],
        callback,
      ),
    setActiveComputedOwnerResolver,
    getAsyncBoundary,
    getErrorBoundary: owner => runWithOwner(owner, getErrorBoundary),
    areHydrationClaimsDisabled,
    withHydrationClaimsDisabled,
  });
}
