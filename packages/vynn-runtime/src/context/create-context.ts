import { createOwner, getOwner, runWithOwner } from "@vynn/reactivity/internal/owner";
import { getOwnerContext, setOwnerContext } from "./owner-context";
import { createRenderSlotAccessor } from "../render/render-slot";

export type RuntimeContextProvider<T> = (props: {
  value: T;
  children: unknown;
}) => unknown;

/**
 * Creates a framework context and a provider that captures its own Owner in
 * the render slot so descendants retain the provider scope after invocation.
 */
export function createContext<T>() {
  const id = Symbol();

  function Provider(props: { value: T; children: unknown }): unknown {
    const owner = createOwner(getOwner(), { identity: false });

    return runWithOwner(owner, () => {
      setOwnerContext(id, { value: props.value });

      let hasResolvedChildren = false;
      let resolvedChildren: unknown;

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

      return [slot];
    });
  }

  function useContext(): T {
    const entry = getOwnerContext<{ value: T }>(id);

    if (entry === undefined) {
      throw new Error("Context used without wrapping it in its Provider");
    }

    return entry.value;
  }

  return [Provider, useContext] as const;
}
