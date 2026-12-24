/**
 * Backwards-compatible integration entry point.
 *
 * Runtime state lives in runtime.ts so every import path shares the same
 * Owner, graph, scheduler, and boundary registries.
 */
export {
  configureReactivityRuntime,
  getRuntimeErrorBoundary,
  getRuntimeAsyncBoundary,
  areRuntimeHydrationClaimsDisabled,
  withRuntimeHydrationClaimsDisabled,
  beginRuntimeHydrationAttempt,
  rollbackRuntimeHydrationAttempt,
  enterAsyncBoundary,
  getAsyncBoundary,
} from "./runtime.js";

export type {
  ReactivityRuntimeIntegration,
  AsyncBoundaryHandler,
} from "./runtime.js";
