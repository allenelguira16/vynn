import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { configureRenderRuntime } from "@vynn/render/internal/runtime-integration";
import { getErrorBoundary } from "@vynn/render/internal/context/error-boundary-context";
import { getAsyncBoundary } from "./context/async-boundary";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "@vynn/render/internal/client/hydration-runtime";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({
  getErrorBoundary,
  getAsyncBoundary,
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
});
