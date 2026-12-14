import { getOwnerContext, setOwnerContext } from "../context/owner-context";
import { createOwner, getOwner, runWithOwner } from "../life-cycle/owner";
import { createRenderSlotAccessor } from "../render/render-slot";
import { JSX } from "../types/jsx";

/**
 * Creates a context provider and its corresponding consumer hook.
 *
 * Each provider establishes an isolated context scope. Descendant render
 * accessors capture this lightweight lifecycle Owner so context remains
 * available after the Provider function returns.
 *
 * @template T The type of the context value.
 * @returns A readonly tuple containing the Provider component and useContext hook.
 */
export function createContext<T>() {
  const id = Symbol();

  function Provider(props: { value: T; children: JSX.Element }): JSX.Element {
    const owner = createOwner(getOwner(), { identity: false });

    return runWithOwner(owner, () => {
      setOwnerContext(id, { value: props.value });

      let hasResolvedChildren = false;
      let resolvedChildren: JSX.Element;

      const slot = createRenderSlotAccessor(
        () => {
          if (!hasResolvedChildren) {
            resolvedChildren = props.children;
            hasResolvedChildren = true;
          }

          return resolvedChildren;
        },
        () => ({ owner }),
      );

      return [slot] as unknown as JSX.Element;
    });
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
