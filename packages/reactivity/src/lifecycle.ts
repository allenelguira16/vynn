import {
  bindOwner,
  getOwner,
  getOwnerCleanups,
  getOwnerMounts,
  reportOwnerError,
  runWithOwner,
  type Owner,
} from "./owner";
import { getActiveContextOwner } from "./graph";

export type DestroyFn = () => void;

export function onDestroy(callback: DestroyFn): void {
  const owner = getOwner();
  if (!owner) throw new Error("[vynn/reactivity]: onDestroy() must run inside an Owner.");
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/reactivity]: Cannot register onDestroy() on a disposing Owner.");
  }
  getOwnerCleanups(owner).push(bindOwner(callback, owner));
}

export function onMount(callback: () => void | (() => void)): void {
  const owner = getOwner();
  if (!owner) throw new Error("[vynn/reactivity]: onMount() must run inside an Owner.");
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/reactivity]: Cannot register onMount() on a disposing Owner.");
  }
  getOwnerMounts(owner).push(bindOwner(callback, owner));
}

export type OwnerMountCallback = () => void | (() => void);

/**
 * Removes mount registrations created since the supplied index. The render
 * package uses this to associate registrations with a transparent component
 * invocation without introducing a new Owner per component.
 */
export function takeOwnerMounts(owner: Owner, startIndex = 0): OwnerMountCallback[] {
  if (owner.disposed || owner.disposing) return [];
  const mounts = owner.mounts;
  if (!mounts?.length) return [];
  const start = Math.max(0, Math.min(startIndex, mounts.length));
  return mounts.splice(start);
}

/** Execute mount callbacks previously taken for one component invocation. */
export function runOwnerMountCallbacks(
  owner: Owner,
  callbacks: readonly OwnerMountCallback[],
): void {
  if (owner.disposed || owner.disposing) return;
  for (const callback of callbacks) {
    if (owner.disposed || owner.disposing) return;
    try {
      runWithOwner(owner, () => {
        const cleanup = callback();
        if (typeof cleanup === "function") getOwnerCleanups(owner).push(cleanup);
      });
    } catch (cause) {
      reportOwnerError(owner, cause);
    }
  }
}

/** Called by the client renderer after the associated Owner has mounted. */
export function flushOwnerMounts(owner: Owner): void {
  runOwnerMountCallbacks(owner, takeOwnerMounts(owner));
}

export type ContextKey<T> = symbol & { readonly __valueType?: T };

export function createContextKey<T>(description?: string): ContextKey<T> {
  return Symbol(description) as ContextKey<T>;
}

export function setOwnerContext<T>(key: symbol, value: T): void {
  const owner = getOwner();
  if (!owner) throw new Error("[vynn/reactivity]: Context can only be set inside an Owner.");
  (owner.context ??= new Map()).set(key, value);
}

export function getOwnerContext<T>(key: ContextKey<T> | symbol): T | undefined {
  let owner = getOwner() ?? getActiveContextOwner();
  while (owner) {
    if (owner.context?.has(key)) return owner.context.get(key) as T;
    owner = owner.parent;
  }
  return undefined;
}
