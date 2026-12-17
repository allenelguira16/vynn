import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { configureRenderRuntime } from "@vynn/render/internal/runtime-integration";
import { getErrorBoundary } from "vynn/internal/context/error-boundary";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "@vynn/render/internal/client/hydration-runtime";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({
  getErrorBoundary,
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
});
