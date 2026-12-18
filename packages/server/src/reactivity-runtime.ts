import { configureReactivityRuntime } from "@vynn/reactivity";
import { configureRenderRuntime } from "@vynn/render";
import { getErrorBoundary } from "@vynn/render";

configureRenderRuntime({ getErrorBoundary });

configureReactivityRuntime({ getErrorBoundary });
