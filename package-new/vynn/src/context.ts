import type { Renderable } from "@vynn/render";
import { createOwner, getOwner, runWithOwner } from "@vynn/reactivity";
import {
  createContextKey,
  getOwnerContext,
  setOwnerContext,
  type ContextKey,
} from "@vynn/reactivity/internal";

export type ContextProviderProps<Value> = {
  value: Value;
  children?: Renderable;
};

export type ContextProvider<Value> = (
  props: ContextProviderProps<Value>,
) => Renderable;

export interface Context<Value> {
  readonly defaultValue: Value | undefined;
  readonly Provider: ContextProvider<Value>;
}

const contextKeys = new WeakMap<object, ContextKey<unknown>>();

/**
 * Create an Owner-scoped context. Providers create one child Owner and return
 * an accessor so the framework resolves their children inside that context.
 */
export function createContext<Value>(defaultValue?: Value): Context<Value> {
  const key = createContextKey<Value>("vynn.context");

  const Provider: ContextProvider<Value> = props => {
    const parent = getOwner();
    if (!parent) {
      throw new Error("[vynn]: A context Provider must be created inside a render Owner.");
    }

    const owner = createOwner(parent);
    runWithOwner(owner, () => setOwnerContext(key, props.value));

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

  const context: Context<Value> = { defaultValue, Provider };
  contextKeys.set(context, key as ContextKey<unknown>);
  return context;
}

/** Read the nearest Provider value, or the context's default value. */
export function useContext<Value>(context: Context<Value>): Value | undefined {
  const key = contextKeys.get(context);
  if (!key) {
    throw new TypeError("[vynn]: useContext() expects a context created by createContext().");
  }

  const value = getOwnerContext<Value>(key);
  return value === undefined ? context.defaultValue : value;
}
