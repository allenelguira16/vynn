import { bindOwner, getOwner, getOwnerCleanups } from "./owner";

export type DestroyFn = () => void;

/**
 * Registers a callback to run when the current owner scope is destroyed.
 *
 * Must be called while an owner scope is active.
 *
 * @param callback The function to run when the owner scope is destroyed.
 */
export function onDestroy(callback: DestroyFn): void {
  const owner = getOwner();

  if (!owner) {
    throw new Error("onDestroy must be called within an active owner");
  }

  getOwnerCleanups(owner).push(bindOwner(callback));
}
