import { getOwner, getOwnerCleanups } from "@vynn-new/reactivity";
import { setAttribute } from "./attributes.js";

type EventHandler = ((event: Event) => unknown) | null | undefined;

function eventName(name: string): string {
  const raw = name.startsWith("on") ? name.slice(2) : name;
  const normalized = raw.toLowerCase();
  return normalized === "doubleclick" ? "dblclick" : normalized;
}

function installEvent(element: Element, name: string, handler: EventHandler): () => void {
  if (typeof handler !== "function") return () => undefined;
  const type = eventName(name);
  const listener: EventListener = event => handler(event);
  element.addEventListener(type, listener);
  return () => element.removeEventListener(type, listener);
}

function installRef(element: Element, ref: unknown): () => void {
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

export interface SpreadBinding {
  (next: unknown): void;
  dispose(): void;
}

/** Slower spread fallback; normal attributes remain direct compiler bindings. */
export function createSpreadBinding(element: Element): SpreadBinding {
  const previous = new Map<string, unknown>();
  const eventCleanups = new Map<string, () => void>();
  const refCleanups = new Map<string, () => void>();
  let disposed = false;

  const update = (next: unknown): void => {
    if (disposed) return;
    const values = typeof next === "object" && next !== null
      ? next as Record<string, unknown>
      : {};
    const names = new Set(Object.keys(values));

    for (const [name] of previous) {
      if (names.has(name)) continue;
      previous.delete(name);
      if (/^on[A-Z]/.test(name)) {
        eventCleanups.get(name)?.();
        eventCleanups.delete(name);
      } else if (name === "ref") {
        refCleanups.get(name)?.();
        refCleanups.delete(name);
      } else if (name !== "key" && name !== "children") {
        setAttribute(element, name, null);
      }
    }

    for (const [name, value] of Object.entries(values)) {
      if (previous.has(name) && Object.is(previous.get(name), value)) continue;
      previous.set(name, value);
      if (/^on[A-Z]/.test(name)) {
        eventCleanups.get(name)?.();
        eventCleanups.set(name, installEvent(element, name, value as EventHandler));
      } else if (name === "ref") {
        refCleanups.get(name)?.();
        refCleanups.set(name, installRef(element, value));
      } else if (name !== "key" && name !== "children") {
        setAttribute(element, name, value);
      }
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of eventCleanups.values()) cleanup();
    for (const cleanup of refCleanups.values()) cleanup();
    eventCleanups.clear();
    refCleanups.clear();
    previous.clear();
  };

  const owner = getOwner();
  if (owner) getOwnerCleanups(owner).push(dispose);
  return Object.assign(update, { dispose });
}
