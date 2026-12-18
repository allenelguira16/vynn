/**
 * Shared tagged serializer used by both server-function transport and
 * server-rendered async resource hydration.
 */
export {
  registerServerFunctionCodec,
  serializeServerFunctionValue,
  deserializeServerFunctionValue,
  type ServerFunctionCodec,
} from "./shared/serialization.ts";

export { serializeAsyncHydrationValue, deserializeAsyncHydrationValue } from "./resource-serialization.ts";
