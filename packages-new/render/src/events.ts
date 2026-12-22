import { getOwner, getOwnerCleanups } from "@vynn-new/reactivity";

export type EventHandler = ((event: Event) => unknown) | null | undefined;
export type EventBinding = ((handler: EventHandler) => void) & { dispose(): void };
export type RefBinding = ((ref: unknown) => void) & { dispose(): void };

function normalizeEventName(name: string): string {
  const raw = name.startsWith("on") ? name.slice(2) : name;
  const normalized = raw.toLowerCase();
  return normalized === "doubleclick" ? "dblclick" : normalized;
}

function registerCleanup(cleanup: () => void): void {
  const owner = getOwner();
  if (owner) getOwnerCleanups(owner).push(cleanup);
}

function applyRef(element: Element, ref: unknown): () => void {
  if (typeof ref === "function") {
    const callback = ref as (value: Element | null) => void;
    callback(element);
    return () => callback(null);
  }

  if (typeof ref !== "object" || ref === null) return () => undefined;
  const target = ref as Record<string, unknown>;
  const key = "current" in target ? "current" : "value" in target ? "value" : null;
  if (!key) return () => undefined;

  target[key] = element;
  return () => {
    if (target[key] === element) target[key] = null;
  };
}

/** Installs a stable listener whose current callback can change reactively. */
export function createEventBinding(
  element: Element,
  name: string,
  options?: boolean | AddEventListenerOptions
): EventBinding {
  let current: EventHandler;
  let disposed = false;
  const listener: EventListener = event => {
    current?.(event);
  };
  const eventName = normalizeEventName(name);

  element.addEventListener(eventName, listener, options);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    current = undefined;
    element.removeEventListener(eventName, listener, options);
  };

  registerCleanup(dispose);

  const update = (handler: EventHandler): void => {
    if (!disposed) current = handler;
  };

  return Object.assign(update, { dispose });
}

/** Updates callback/object refs without retaining obsolete ref targets. */
export function createRefBinding(element: Element): RefBinding {
  let cleanup: (() => void) | undefined;
  let disposed = false;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cleanup?.();
    cleanup = undefined;
  };

  registerCleanup(dispose);

  const update = (ref: unknown): void => {
    if (disposed) return;
    cleanup?.();
    cleanup = applyRef(element, ref);
  };

  return Object.assign(update, { dispose });
}

/** One-off event installation for static handlers. */
export function setEvent(
  element: Element,
  name: string,
  handler: EventHandler,
  options?: boolean | AddEventListenerOptions
): () => void {
  const binding = createEventBinding(element, name, options);
  binding(handler);
  return binding.dispose;
}

/** One-off ref installation for static refs. */
export function setRef(element: Element, ref: unknown): () => void {
  const binding = createRefBinding(element);
  binding(ref);
  return binding.dispose;
}
