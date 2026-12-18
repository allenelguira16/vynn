import { configureReactivityRuntime } from "@vynn/reactivity";
import { configureRenderRuntime } from "@vynn/render";
import { getErrorBoundary } from "@vynn/render";
import { getAsyncBoundary } from "./context/async-boundary";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "@vynn/render";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({
  getErrorBoundary,
  getAsyncBoundary,
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
});
