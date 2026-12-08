import { $computed, type Computed, type ComputedOptions } from "./computed";
import { node, notify, track } from "./graph";
import {
  readOptimisticActionValue,
  stageOptimisticActionValue,
} from "./async/action-context";

export type OptimisticSetter<T> = (next: T | ((previous: T) => T)) => T;

/**
 * Creates a value that can be temporarily overridden by an active action.
 *
 * The visible guess is action-owned. On success it is removed after the
 * action's staged source writes commit; on failure it is removed without
 * publishing those writes. Concurrent actions keep isolated guesses, with
 * the newest live action taking precedence.
 *
 * This is the scalar optimistic primitive. It deliberately does not claim
 * Solid's graph-lane semantics for async derivations or optimistic stores.
 */
export function createOptimistic<T>(
  source: T | (() => T),
  options?: ComputedOptions<T>,
): [Computed<T>, OptimisticSetter<T>] {
  const identity = {};
  const invalidation = node();
  const readSource = typeof source === "function"
    ? source as () => T
    : () => source;

  const value = $computed(() => {
    track(invalidation);
    const optimistic = readOptimisticActionValue<T>(identity);
    return optimistic.found ? optimistic.value : readSource();
  }, options);

  const set: OptimisticSetter<T> = next => {
    const previous = value.value;
    const resolved = typeof next === "function"
      ? (next as (previous: T) => T)(previous)
      : next;

    stageOptimisticActionValue(identity, resolved, () => notify(invalidation));
    return resolved;
  };

  return [value, set];
}
