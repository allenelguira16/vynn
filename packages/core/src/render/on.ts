import { getOwner, registerCleanup, runWithOwner } from "../life-cycle/owner";

export function $on<E extends Element>(
  element: E,
  event: string,
  handler: EventListenerOrEventListenerObject,
  capture = false
): () => void {
  if (import.meta.env.SSR) return () => {};

  const owner = getOwner();
  const listener: EventListener = eventObject => {
    const invoke = () => {
      if (typeof handler === "function") handler.call(element, eventObject);
      else handler.handleEvent(eventObject);
    };

    if (owner) runWithOwner(owner, invoke);
    else invoke();
  };

  const options: AddEventListenerOptions = { capture };
  element.addEventListener(event, listener, options);

  let active = true;
  let unregister = () => {};

  const dispose = () => {
    if (!active) return;
    active = false;
    element.removeEventListener(event, listener, options);
    unregister();
  };

  unregister = registerCleanup(dispose);
  return dispose;
}
