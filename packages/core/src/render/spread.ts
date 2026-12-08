import { getOwner, registerCleanup, runWithOwner } from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { setDOMAttributeValue } from "./attr";
import { SSR_ELEMENT } from "../server/nodes";

type Props = Record<string, unknown>;
type PropsAccessor = Props | (() => Props);

function isEventName(name: string): boolean {
  return /^on[A-Z]/.test(name);
}

function toEventName(name: string): string {
  return name.slice(2).toLowerCase();
}

export function $spread<E extends Element>(
  element: E,
  props: PropsAccessor
): () => void {
  if (import.meta.env.SSR) {
    const next = typeof props === "function" ? props() : props;
    for (const [name, rawValue] of Object.entries(next ?? {})) {
      if (name === "key" || name === "children" || name === "ref" || /^on[A-Z]/.test(name)) {
        continue;
      }
      const value = typeof rawValue === "function" ? (rawValue as () => unknown)() : rawValue;
      setDOMAttributeValue(element as E | SSR_ELEMENT, name, value);
    }
    return () => {};
  }

  const owner = getOwner();
  const listeners = new Map<string, EventListener>();
  const attributes = new Set<string>();
  const wrappedHandlers = new WeakMap<Function, EventListener>();
  let disposed = false;

  const getListener = (handler: Function): EventListener => {
    let listener = wrappedHandlers.get(handler);
    if (listener) return listener;

    listener = event => {
      const invoke = () => handler.call(element, event);
      if (owner) runWithOwner(owner, invoke);
      else invoke();
    };

    wrappedHandlers.set(handler, listener);
    return listener;
  };

  const update = () => {
    const next = typeof props === "function" ? props() : props;
    const nextAttributes = new Set<string>();
    const nextEvents = new Map<string, EventListener>();

    for (const [name, value] of Object.entries(next)) {
      if (isEventName(name)) {
        if (typeof value === "function") nextEvents.set(toEventName(name), getListener(value));
        continue;
      }

      nextAttributes.add(name);
      setDOMAttributeValue(element, name, value);
    }

    for (const name of attributes) {
      if (!nextAttributes.has(name)) setDOMAttributeValue(element, name, null);
    }

    for (const [event, listener] of listeners) {
      if (nextEvents.get(event) !== listener) element.removeEventListener(event, listener);
    }

    for (const [event, listener] of nextEvents) {
      if (listeners.get(event) !== listener) element.addEventListener(event, listener);
    }

    attributes.clear();
    for (const name of nextAttributes) attributes.add(name);

    listeners.clear();
    for (const [event, listener] of nextEvents) listeners.set(event, listener);
  };

  const stop = $renderEffect(update);
  let unregister = () => {};

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unregister();
    stop();

    for (const [event, listener] of listeners) {
      element.removeEventListener(event, listener);
    }

    for (const name of attributes) setDOMAttributeValue(element, name, null);
    listeners.clear();
    attributes.clear();
  };

  unregister = registerCleanup(dispose);
  return dispose;
}
