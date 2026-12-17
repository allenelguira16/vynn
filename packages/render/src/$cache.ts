import { $computed } from "@vynn/reactivity";

/** Create a renderer-facing cached getter backed by the shared reactive graph. */
export function $cache<T>(getter: () => T): () => T {
  const value = $computed(getter);
  return () => value.value;
}
