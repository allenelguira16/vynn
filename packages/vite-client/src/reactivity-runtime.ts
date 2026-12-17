import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { getErrorBoundary } from "vynn/internal/context/error-boundary";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "vynn/internal/client/hydration-runtime";

configureReactivityRuntime({
  getErrorBoundary,
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
});
