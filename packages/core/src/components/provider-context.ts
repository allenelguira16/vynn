import { getOwner, getOwnerContextMap } from "../life-cycle/owner";
import type { JSX } from "../types/jsx";

export function createContext<T>() {
  const id = Symbol("vynn.core.context");

  function Provider(props: { value: T; children: JSX.Element }) {
    const owner = getOwner();
    if (!owner) {
      throw new Error("[vynn/core] A context Provider must be rendered inside a component owner.");
    }

    getOwnerContextMap(owner).set(id, props.value);
    return props.children;
  }

  function useContext(): T {
    let owner = getOwner();

    while (owner) {
      if (owner.context?.has(id)) return owner.context.get(id) as T;
      owner = owner.parent;
    }

    throw new Error("[vynn/core] Context was read without a matching Provider.");
  }

  return [Provider, useContext] as const;
}
