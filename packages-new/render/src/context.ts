import {
  createOwner,
  getOwner,
  getOwnerContext,
  runWithOwner,
  setOwnerContext,
  untrack
} from "@vynn-new/reactivity";
import type { RenderValue } from "./dom/nodes.js";

export interface ContextProviderProps<T> {
  readonly value: T;
  readonly children?: RenderValue;
}

/**
 * Creates a provider component and its matching context consumer.
 *
 * Each Provider gets a non-identity Owner scope. This keeps context isolated
 * from siblings and nested providers without allocating a reactive resource
 * or consuming an async-hydration resource ID.
 */
export function createContext<T>() {
  const id = Symbol("vynn.context");

  function Provider(props: ContextProviderProps<T>): RenderValue {
    const parent = getOwner();
    if (!parent) {
      throw new Error("[Vynn] Context Provider must be rendered inside an active Owner.");
    }

    const owner = createOwner(parent, { identity: false });
    return runWithOwner(owner, () => {
      setOwnerContext(id, { value: untrack(() => props.value) });
      return props.children ?? null;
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
