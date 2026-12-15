import {
  getOwner,
  getOwnerMounts,
  bindOwner,
} from "@vynn/reactivity/internal/owner";
import { isRuntimeServer } from "../environment";

/** Registers a callback to run when the current owner scope is mounted. */
export function onMount(callback: () => void): void;
export function onMount(callback: () => () => void): void;

export function onMount(callback: () => void | (() => void)): void {
  if (isRuntimeServer()) return;

  const owner = getOwner();
  if (!owner) throw new Error("onMount must be called within an active owner");

  getOwnerMounts(owner).push(bindOwner(callback));
}
