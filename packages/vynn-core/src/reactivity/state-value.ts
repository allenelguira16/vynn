import { assertNotInComputedGetter, node, notify, track } from "./graph";
import { markRef, type WritableReactiveRef } from "./ref";

/**
 * Creates a lightweight writable state cell for an already-evaluated value.
 *
 * The compiler uses this helper for statically non-function $state initializers
 * so those call sites do not retain the async initializer runtime.
 */
export function createStateValue<T>(value: T): WritableReactiveRef<T> {
  assertNotInComputedGetter("$state");

  const source = node();
  let current = value;

  return markRef<{ value: T }, T>(
    {
      get value() {
        track(source);
        return current;
      },
      set value(next: T) {
        if (Object.is(current, next)) return;
        current = next;
        notify(source);
      },
    },
    true,
  ) as WritableReactiveRef<T>;
}
