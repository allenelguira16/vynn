import { node, notify, track } from "./graph";
import { markRef, type WritableReactiveRef } from "./ref";

export type State<T> = WritableReactiveRef<T>;

/**
 * Creates a plain state cell for an already-evaluated value.
 * Function and Promise values are stored as-is.
 */
export function createStateValue<T>(value: T): State<T> {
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
  ) as State<T>;
}
