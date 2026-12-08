import { createSource, notify, track, batch } from "./graph";
import { markRef, type WritableReactiveRef } from "./ref";

export type State<T> = WritableReactiveRef<T>;

function createCell<T>(initial: T): State<T> {
  const source = createSource();
  let value = initial;

  return markRef({
    get value() {
      track(source);
      return value;
    },
    set value(next: T) {
      if (Object.is(value, next)) return;
      value = next;
      batch(() => notify(source));
    }
  }, true) as State<T>;
}

export function createStateValue<T>(value: T): State<T> {
  return createCell(value);
}

export function $state<T>(initializer: () => T): State<T>;
export function $state<T>(initial?: T): State<T>;
export function $state<T>(initial?: T | (() => T)): State<T> {
  const value = typeof initial === "function"
    ? (initial as () => T)()
    : initial as T;

  return createCell(value);
}
