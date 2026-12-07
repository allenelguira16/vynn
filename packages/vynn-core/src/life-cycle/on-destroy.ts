import { bindRuntimeContext } from "../runtime/context";
import { addOwnerCleanup, getOwner } from "./owner";

export type DestroyFn = () => void;

/**
 * Registers a callback to run when the current component is destroyed.
 *
 * Must be called while a component owner is active.
 *
 * @param callback The function to run when the component is destroyed.
 */
export function onDestroy(callback: DestroyFn): void {
  const owner = getOwner();

  if (!owner) {
    throw new Error("onDestroy must be called within a component");
  }

  addOwnerCleanup(owner, bindRuntimeContext(callback));
}
