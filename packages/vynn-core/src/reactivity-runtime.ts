import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { getErrorBoundary } from "./context/error-boundary";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "./client/hydration-runtime";

configureReactivityRuntime({
  getErrorBoundary,
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
});
