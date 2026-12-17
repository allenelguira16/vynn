import { bindOwner, getOwner, $renderEffect } from "@vynn/reactivity";
import { getOwnerCleanups } from "@vynn/reactivity/internal";
import {
  setRenderAttribute,
  type AttributeValue,
} from "./$attr";
import { getRenderHost, type RenderElement } from "./host";

type EventDescriptor = {
  eventName: string;
  capture: boolean;
};

type EventBinding = EventDescriptor & {
  handler: (...args: unknown[]) => unknown;
  dispose: () => void;
};

const NO_REF = Symbol("vynn.render.no-ref");

function getEventAttribute(name: string): EventDescriptor | undefined {
  if (name.startsWith("on:")) {
    const parts = name.slice(3).split(".");
    const eventName = parts[0]?.toLowerCase();
    if (!eventName) return undefined;
    return {
      eventName: eventName === "doubleclick" ? "dblclick" : eventName,
      capture: parts.includes("capture"),
    };
  }

  if (name.length <= 2 || !name.startsWith("on") || name[2] !== name[2]!.toUpperCase()) {
    return undefined;
  }

  const capture = name.endsWith("Capture");
  const event = name.slice(2, capture ? -7 : undefined).toLowerCase();
  if (!event) return undefined;

  return {
    eventName: event === "doubleclick" ? "dblclick" : event,
    capture,
  };
}

function setRef(ref: unknown, element: RenderElement | null): void {
  if (typeof ref === "function") {
    (ref as (value: RenderElement | null) => void)(element);
    return;
  }

  if (ref && typeof ref === "object" && "current" in ref) {
    (ref as { current: RenderElement | null }).current = element;
  }
}

function isAttributeValue(value: unknown): value is AttributeValue {
  return value == null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    Array.isArray(value) ||
    typeof value === "object";
}

/**
 * Reactively applies spread props through shared attribute and host event APIs.
 * Function-valued non-event props are treated as accessors.
 */
export function $spread<P extends Record<string, unknown>>(
  element: RenderElement,
  props: () => P,
): void {
  const host = getRenderHost();

  if (host.platform === "server") {
    const next = props() ?? ({} as P);
    for (const [name, rawValue] of Object.entries(next)) {
      if (
        name === "key" ||
        name === "children" ||
        name === "ref" ||
        getEventAttribute(name)
      ) {
        continue;
      }

      const value = typeof rawValue === "function"
        ? (rawValue as () => unknown)()
        : rawValue;
      if (!isAttributeValue(value)) {
        throw new TypeError("[vynn/render]: Invalid spread attribute value for " + name + ".");
      }
      setRenderAttribute(element, name, value);
    }
    return;
  }

  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/render]: $spread() must run inside a render Owner.");
  }

  const previousKeys = new Set<string>();
  const eventBindings = new Map<string, EventBinding>();
  let currentRef: unknown = NO_REF;

  const removeEvent = (name: string): void => {
    const binding = eventBindings.get(name);
    if (!binding) return;
    binding.dispose();
    eventBindings.delete(name);
  };

  const updateEvent = (
    name: string,
    descriptor: EventDescriptor,
    handler: unknown,
  ): void => {
    if (typeof handler !== "function") {
      removeEvent(name);
      return;
    }

    const current = eventBindings.get(name);
    if (current) {
      if (
        current.eventName === descriptor.eventName &&
        current.capture === descriptor.capture
      ) {
        current.handler = handler as (...args: unknown[]) => unknown;
        return;
      }
      removeEvent(name);
    }

    const binding = {
      ...descriptor,
      handler: handler as (...args: unknown[]) => unknown,
      dispose: () => {},
    };

    binding.dispose = host.events.listen(
      element,
      descriptor.eventName,
      bindOwner((event: unknown) => binding.handler(event), owner),
      descriptor.capture,
    );

    eventBindings.set(name, binding);
  };

  const clearRef = (): void => {
    if (currentRef === NO_REF) return;
    setRef(currentRef, null);
    currentRef = NO_REF;
  };

  const cleanup = (): void => {
    for (const name of [...eventBindings.keys()]) removeEvent(name);
    clearRef();

    for (const name of previousKeys) {
      if (
        name !== "key" &&
        name !== "children" &&
        name !== "ref" &&
        !getEventAttribute(name)
      ) {
        setRenderAttribute(element, name, undefined);
      }
    }
    previousKeys.clear();
  };

  getOwnerCleanups(owner).push(cleanup);

  $renderEffect(() => {
    const next = props() ?? ({} as P);
    const keys = new Set(Object.keys(next));

    for (const name of previousKeys) {
      if (keys.has(name)) continue;
      if (getEventAttribute(name)) {
        removeEvent(name);
      } else if (name === "ref") {
        clearRef();
      } else if (name !== "key" && name !== "children") {
        setRenderAttribute(element, name, undefined);
      }
    }

    for (const name of keys) {
      const rawValue = next[name];

      if (name === "key" || name === "children") continue;

      if (name === "ref") {
        if (rawValue !== currentRef) {
          clearRef();
          if (rawValue != null) {
            setRef(rawValue, element);
            currentRef = rawValue;
          }
        }
        continue;
      }

      const event = getEventAttribute(name);
      if (event) {
        updateEvent(name, event, rawValue);
        continue;
      }

      const value = typeof rawValue === "function"
        ? (rawValue as () => unknown)()
        : rawValue;
      if (!isAttributeValue(value)) {
        throw new TypeError("[vynn/render]: Invalid spread attribute value for " + name + ".");
      }
      setRenderAttribute(element, name, value);
    }

    previousKeys.clear();
    for (const name of keys) previousKeys.add(name);
  });
}
