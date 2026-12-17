import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { configureRenderRuntime } from "@vynn/render/internal/runtime-integration";
import { getErrorBoundary } from "vynn/internal/context/error-boundary";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({ getErrorBoundary });
