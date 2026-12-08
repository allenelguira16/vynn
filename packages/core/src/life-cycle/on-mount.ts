import { getOwner, registerOwnerMount } from "./owner";

export function onMount(callback: () => void): void;
export function onMount(callback: () => () => void): void;
export function onMount(callback: () => void | (() => void)): void {
  if (import.meta.env.SSR) return;

  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/core] onMount() must be called inside a component owner.");
  }

  registerOwnerMount(owner, callback);
}
