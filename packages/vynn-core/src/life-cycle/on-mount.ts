import { bindOwner, getOwner, getOwnerMounts } from "./owner";

/**
 * Registers a callback to run when the current owner scope is mounted.
 *
 * The callback may return a cleanup function that runs when the
 * active owner scope is destroyed.
 *
 * Must be called while an owner scope is active.
 *
 * @param callback The function to run after the owner scope is mounted.
 */
export function onMount(callback: () => void): void;

export function onMount(callback: () => () => void): void;

export function onMount(callback: () => void | (() => void)): void {
  if (import.meta.env.SSR) {
    return;
  }

  const owner = getOwner();

  if (!owner) {
    throw new Error("onMount must be called within an active owner");
  }

  getOwnerMounts(owner).push(bindOwner(callback));
}
