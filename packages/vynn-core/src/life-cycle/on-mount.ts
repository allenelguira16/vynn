import { bindRuntimeContext } from "../runtime/context";

import { getOwner, getOwnerMounts } from "./owner";

/**
 * Registers a callback to run when the current component is mounted.
 *
 * The callback may return a cleanup function that will be run when the
 * component is destroyed.
 *
 * Must be called while a component owner is active.
 *
 * @param callback The function to run after the component is mounted.
 */
export function onMount(callback: () => void): void;

export function onMount(callback: () => () => void): void;

export function onMount(callback: () => void | (() => void)): void {
  if (import.meta.env.SSR) {
    return;
  }

  const owner = getOwner();

  if (!owner) {
    throw new Error("onMount must be called within a component");
  }

  if (owner.disposed) return;
  getOwnerMounts(owner).push(bindRuntimeContext(callback));
}
