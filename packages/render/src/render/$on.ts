import { bindOwner, getOwner, getOwnerCleanups } from "@vynn/reactivity";
import { addRenderEventListener, removeRenderEventListener } from "../host";

type VynnHTMLElementEventMap = Omit<
  HTMLElementEventMap,
  "contentvisibilityautostatechange" | "pointerrawupdate" | "scrollend" | "scrollsnapchange" | "scrollsnapchanging" | "encrypted"
> & {
  contentvisibilityautostatechange: Event;
  encrypted: MediaEncryptedEvent;
  pointerrawupdate: PointerEvent;
  scrollend: Event;
  scrollsnapchange: Event;
  scrollsnapchanging: Event;
};

type VynnEvent<E extends Element, K extends keyof VynnHTMLElementEventMap> =
  VynnHTMLElementEventMap[K] & {
    readonly currentTarget: E;
  };

/**
 * Registers an event listener on a DOM node.
 *
 * The listener is automatically removed when the current owner scope
 * is disposed.
 *
 * Must be called while an owner scope is active.
 *
 * @template E The element type.
 * @template K The event name.
 * @param element The DOM element to attach the listener to.
 * @param event The name of the event to listen for.
 * @param handler The function to call when the event is dispatched.
 */
export function $on<E extends Element, K extends keyof VynnHTMLElementEventMap>(
  element: E,
  event: K,
  handler: ((event: VynnEvent<E, K>) => void) | null | undefined,
  capture = false,
): void {
  if (import.meta.env.SSR || handler == null) return;

  const owner = getOwner();

  if (!owner) {
    throw new Error(`[vynn]: $on must be used inside an active owner scope`);
  }

  const invoke = bindOwner((event: Event) => {
    handler(event as VynnEvent<E, K>);
  });

  function handle(event: Event) {
    invoke(event);
  }

  addRenderEventListener(element, event, handle, capture);

  getOwnerCleanups(owner).push(() => {
    removeRenderEventListener(element, event, handle, capture);
  });
}
