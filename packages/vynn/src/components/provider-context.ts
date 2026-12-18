import {
  createOwner,
  getOwner,
  getOwnerContext,
  runWithOwner,
  setOwnerContext,
} from "@vynn/reactivity";
import { JSX } from "../types/jsx";

/**
 * Creates a context provider and its corresponding consumer hook.
 *
 * Each provider establishes an isolated context scope. Its children execute
 * under that scope, while the provider itself remains a transparent component.
 *
 * @template T The type of the context value.
 * @returns A readonly tuple containing the Provider component and useContext hook.
 */
export function createContext<T>() {
  const id = Symbol();

  function Provider(props: { value: T; children: JSX.Element }) {
    const owner = createOwner(getOwner(), { identity: false });

    return runWithOwner(owner, () => {
      setOwnerContext(id, { value: props.value });

      // Component children are lowered to lazy accessors. Keep them lazy, but
      // re-enter this Provider's Owner when the renderer evaluates them later.
      const children = props.children;
      return typeof children === "function"
        ? () => runWithOwner(owner, children)
        : children;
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
