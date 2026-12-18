import { getOwner } from "../life-cycle/owner";
import { initializeAsyncRuntime, setAsyncHydrationProbe, setAsyncValueDeserializer } from "./registry";
import { withFakeAsyncApis } from "./fake-async";

/**
 * Initializes the reactive resource registry for hydration.
 *
 * The host supplies the framework's serializer so the reactivity package
 * remains independent from the server-function transport package.
 */
export function initializeAsyncHydrationRuntime(
  deserialize: (value: unknown) => unknown,
): void {
  if (!getOwner()) return;

  initializeAsyncRuntime();
  setAsyncValueDeserializer(deserialize);
  setAsyncHydrationProbe(withFakeAsyncApis);
}
