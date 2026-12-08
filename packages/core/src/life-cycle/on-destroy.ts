import { getOwner, registerOwnerCleanup } from "./owner";

export type DestroyFn = () => void;

export function onDestroy(callback: DestroyFn): void {
  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/core] onDestroy() must be called inside a component owner.");
  }

  registerOwnerCleanup(owner, callback);
}
