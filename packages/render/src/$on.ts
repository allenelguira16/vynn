import { bindOwner, getOwner } from "@vynn/reactivity";
import { getOwnerCleanups } from "@vynn/reactivity/internal";
import {
  getRenderHost,
  type RenderElement,
  type RenderEventHandler,
} from "./host";

/** Attach a compiler-generated event handler and tie its disposer to the Owner. */
export function $on(
  element: RenderElement,
  eventName: string,
  handler: RenderEventHandler,
  capture = false,
): () => void {
  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/render]: Event bindings must be created inside a render Owner.");
  }

  const dispose = getRenderHost().events.listen(
    element,
    eventName,
    bindOwner(handler, owner),
    capture,
  );

  getOwnerCleanups(owner).push(dispose);
  return dispose;
}
