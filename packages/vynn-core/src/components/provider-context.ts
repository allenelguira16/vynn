import { getOwnerContext, setOwnerContext } from "../context/owner-context";
import { $cmpnt } from "../render/$cmpnt";
import { getOwner } from "../life-cycle/owner";
import { createRenderSlotAccessor } from "../render/render-slot";
import { JSX } from "../types/jsx";

/**
 * Creates a context provider and its corresponding consumer hook.
 *
 * The returned provider makes a value available to descendants, while the
 * consumer hook retrieves the nearest value associated with this context.
 *
 * @template T The type of the context value.
 * @returns A readonly tuple containing the `Provider` component and `useContext` hook.
 */
export function createContext<T>() {
  const id = Symbol();

  const Provider = $cmpnt(function Provider(props: { value: T; children: JSX.Element }) {
    const owner = getOwner();

    if (!owner) {
      throw new Error("[Vynn] Context values require an active Owner.");
    }

    setOwnerContext(id, { value: props.value });

    // JSX children are lazy getters. Resolve them only on the first read,
    // inside the Provider Owner, then retain that tree across render retries.
    // Re-running the getter can recreate component Owners on every retry,
    // especially when a nested route accessor suspends on an async resource.
    let hasResolvedChildren = false;
    let resolvedChildren: JSX.Element;

    return createRenderSlotAccessor(
      () => {
        if (!hasResolvedChildren) {
          resolvedChildren = props.children;
          hasResolvedChildren = true;
        }
        return resolvedChildren;
      },
      () => ({ owner }),
    ) as JSX.Element;
  });

  function useContext() {
    const entry = getOwnerContext<{ value: T }>(id);

    if (entry === undefined) {
      throw new Error("Context used without wrapping it in its Provider");
    }

    return entry.value;
  }

  return [Provider, useContext] as const;
}
