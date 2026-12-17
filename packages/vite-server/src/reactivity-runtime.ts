import { configureReactivityRuntime } from "@vynn/reactivity/internal/runtime-integration";
import { getErrorBoundary } from "vynn/internal/context/error-boundary";

configureReactivityRuntime({ getErrorBoundary });
