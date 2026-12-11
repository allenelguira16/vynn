import { getOwnerContext, setOwnerContext } from "../context/owner-context";
import { createOwner, getOwner, runWithOwner } from "../life-cycle/owner";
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
    const value = props.value;
    const parentOwner = getOwner();

    if (!parentOwner) {
      throw new Error("[Vynn] Context providers require an active Owner.");
    }

    // A provider is a transparent lifecycle scope: its descendants inherit
    // context from this Owner, while siblings remain outside the provider.
    const owner = createOwner(parentOwner, { identity: false });
    runWithOwner(owner, () => setOwnerContext(id, { value }));

    // JSX children are lazy getters. Keep their evaluation inside the
    // provider Owner instead of letting the parent insertion scope invoke
    // them after this Provider call has returned.
    return createRenderSlotAccessor(
      () => props.children,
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
