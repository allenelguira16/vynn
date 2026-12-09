import type { JSX } from "../types/jsx";
import {
  createOwner,
  disposeOwner,
  hasOwnerChildren,
  registerOwnerCleanup,
  runWithOwner,
  type Owner
} from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";

const ownerByNode = new WeakMap<Node, Owner>();

export function registerNodeOwner(node: Node, owner: Owner): void {
  if (ownerByNode.get(node) === owner) return;

  ownerByNode.set(node, owner);
  registerOwnerCleanup(owner, () => {
    if (ownerByNode.get(node) === owner) ownerByNode.delete(node);
  });
}

export function hasNodeOwner(node: Node): boolean {
  return ownerByNode.has(node);
}

export function disposeNodeOwner(node: Node): void {
  const owner = ownerByNode.get(node);
  if (!owner) return;

  ownerByNode.delete(node);
  disposeOwner(owner);
}

function containsAccessor(value: unknown): boolean {
  if (typeof value === "function") return true;
  if (!Array.isArray(value)) return false;

  for (const child of value) {
    if (containsAccessor(child)) return true;
  }

  return false;
}

function bindAccessors(value: unknown, owner: Owner): unknown {
  if (typeof value === "function") {
    return () => runWithOwner(owner, () => bindAccessors((value as () => unknown)(), owner));
  }

  if (Array.isArray(value)) {
    return value.map(child => bindAccessors(child, owner));
  }

  return value;
}

export function $cmpnt(
  Component: () => JSX.Element
): () => JSX.Element;
export function $cmpnt<P>(
  Component: (props: P) => JSX.Element
): (props: P) => JSX.Element;
export function $cmpnt<P>(
  Component: ((props: P) => JSX.Element) | (() => JSX.Element)
) {
  return (props: P) => {
    const owner = createOwner();

    if (import.meta.env.SSR) {
      try {
        return untrack(() => runWithOwner(owner, () => Component(props)));
      } catch (error) {
        disposeOwner(owner);
        throw error;
      }
    }
    let value: JSX.Element;

    try {
      value = untrack(() => runWithOwner(owner, () => Component(props)));
    } catch (error) {
      disposeOwner(owner);
      throw error;
    }

    const hasLifetime =
      !!owner.cleanups?.length ||
      !!owner.mounts?.length ||
      hasOwnerChildren(owner) ||
      !!owner.context?.size ||
      containsAccessor(value);

    if (!hasLifetime) {
      disposeOwner(owner);
      return value;
    }

    const marker = document.createTextNode("");
    registerNodeOwner(marker, owner);

    return [bindAccessors(value, owner), marker] as unknown as JSX.Element;
  };
}
