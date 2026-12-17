import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { configureRenderRuntime } from "@vynn/render/internal/runtime-integration";
import { getErrorBoundary } from "@vynn/render/internal/context/error-boundary-context";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({ getErrorBoundary });
