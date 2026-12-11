import { getOwnerContext, setOwnerContext } from "../context/owner-context";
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

  function Provider(props: { value: T; children: JSX.Element }) {
    const owner = getOwner();

    if (!owner) {
      throw new Error("[Vynn] Context values require an active Owner.");
    }

    setOwnerContext(id, { value: props.value });

    // JSX children are lazy getters. Preserve the Owner where the Provider
    // wrote its value so deferred descendants still inherit that context.
    // Evaluate the getter once: a render retry must reuse the same child tree
    // instead of constructing a fresh set of component Owners.
    let initialized = false;
    let children: JSX.Element;

    return createRenderSlotAccessor(
      () => {
        if (!initialized) {
          children = props.children;
          initialized = true;
        }

        return children;
      },
      () => ({ owner }),
    ) as JSX.Element;
  }

  function useContext() {
    const entry = getOwnerContext<{ value: T }>(id);

    if (entry === undefined) {
      throw new Error("Context used without wrapping it in its Provider");
    }

    return entry.value;
  }

  return [Provider, useContext] as const;
}
