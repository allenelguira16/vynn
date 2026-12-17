import type { Renderable } from "@vynn/render";
import { createOwner, getOwner, runWithOwner } from "@vynn/reactivity";
import {
  createContextKey,
  getOwnerContext,
  setOwnerContext,
} from "@vynn/reactivity/internal";

export type ContextProviderProps<Value> = {
  value: Value;
  children?: Renderable;
};

export type ContextProvider<Value> = (
  props: ContextProviderProps<Value>,
) => Renderable;

/**
 * Create an Owner-scoped context Provider and its corresponding consumer hook.
 * The hook reads the nearest Provider value and throws when no matching
 * Provider is active.
 */
export function createContext<Value>(): readonly [
  ContextProvider<Value>,
  () => Value,
] {
  const key = createContextKey<{ value: Value }>("vynn.context");

  const Provider: ContextProvider<Value> = props => {
    const parent = getOwner();
    if (!parent) {
      throw new Error("[vynn]: A context Provider must be created inside a render Owner.");
    }

    const owner = createOwner(parent);
    runWithOwner(owner, () => setOwnerContext(key, { value: props.value }));

    return () => {
      if (owner.disposed || owner.disposing) return null;

      return runWithOwner(owner, () => {
        // Compiled JSX props use lazy getters. Read children only after
        // entering the provider Owner so nested components observe its value.
        const children = props.children;
        return typeof children === "function"
          ? (children as () => Renderable)()
          : children ?? null;
      });
    };
  };

  const useValue = (): Value => {
    const entry = getOwnerContext<{ value: Value }>(key);
    if (entry === undefined) {
      throw new Error("Context used without wrapping it in its Provider");
    }

    return entry.value;
  };

  return [Provider, useValue] as const;
}
