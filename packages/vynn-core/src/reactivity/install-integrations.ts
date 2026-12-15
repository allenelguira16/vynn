import { installReactiveIntegrations } from "@vynn/reactivity/internal/integrations";
import { getAsyncBoundary } from "../context/async-boundary";
import { getErrorBoundary } from "../context/error-boundary";
import { areHydrationClaimsDisabled, withHydrationClaimsDisabled } from "../client/hydration-runtime";
import {
  runWithComputedOwnerScopes,
  setActiveComputedOwnerResolver,
} from "../life-cycle/owner-context-scope";
import { runWithOwner } from "../life-cycle/owner";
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
