import type { JSX } from "../types/jsx";
import { createContext as createRuntimeContext } from "@vynn/runtime/context/create-context";

/** Public JSX-typed compatibility wrapper around the shared runtime context API. */
export function createContext<T>() {
  const [Provider, useContext] = createRuntimeContext<T>();

  return [
    Provider as (props: { value: T; children: JSX.Element }) => JSX.Element,
    useContext,
  ] as const;
}
