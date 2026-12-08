export interface Owner {
  parent: Owner | null;
  children?: Owner[];
  cleanups?: Array<() => void>;
  mounts?: Array<() => void | (() => void)>;
  context?: Map<string | symbol, unknown>;
  mounted?: boolean;
  disposing?: boolean;
  disposed: boolean;
}

let activeOwner: Owner | null = null;
let mountFlushDepth = 0;
const pendingMountRoots: Owner[] = [];

export function getOwner(): Owner | null {
  return activeOwner;
}

export function getOwnerContextMap(owner: Owner): Map<string | symbol, unknown> {
  return (owner.context ??= new Map<string | symbol, unknown>());
}

export function createOwner(parent: Owner | null = getOwner()): Owner {
  if (parent?.disposed) {
    throw new Error("[vynn/core] Cannot create an owner under a disposed parent.");
  }

  const owner: Owner = {
    parent,
    disposed: false
  };

  if (parent) (parent.children ??= []).push(owner);
  return owner;
}

export function runWithOwner<T>(owner: Owner | null, callback: () => T): T {
  if (owner?.disposed && !owner.disposing) {
    throw new Error("[vynn/core] Cannot run code inside a disposed owner.");
  }

  const previous = activeOwner;
  activeOwner = owner;

  try {
    return callback();
  } finally {
    activeOwner = previous;
  }
}

export function registerCleanup(callback: () => void): () => void {
  const owner = getOwner();
  if (!owner) return () => {};

  return registerOwnerCleanup(owner, callback);
}

export function registerOwnerCleanup(owner: Owner, callback: () => void): () => void {
  if (owner.disposed) {
    throw new Error("[vynn/core] Cannot register cleanup on a disposed owner.");
  }

  let active = true;
  const cleanups = (owner.cleanups ??= []);
  const wrapped = () => {
    if (!active) return;
    active = false;
    runWithOwner(owner, callback);
  };

  cleanups.push(wrapped);

  return () => {
    if (!active) return;
    active = false;

    const current = owner.cleanups;
    if (!current) return;

    const index = current.indexOf(wrapped);
    if (index !== -1) current.splice(index, 1);
  };
}

export function registerOwnerMount(
  owner: Owner,
  callback: () => void | (() => void)
): void {
  if (owner.disposed) {
    throw new Error("[vynn/core] Cannot register onMount on a disposed owner.");
  }

  if (owner.mounted) {
    const cleanup = runWithOwner(owner, callback);
    if (typeof cleanup === "function") registerOwnerCleanup(owner, cleanup);
    return;
  }

  (owner.mounts ??= []).push(callback);
}

export function flushOwnerMounts(owner: Owner | null): void {
  if (!owner || owner.disposed) return;

  pendingMountRoots.push(owner);
  if (mountFlushDepth > 0) return;

  mountFlushDepth++;

  const errors: unknown[] = [];

  const flushTree = (current: Owner): void => {
    if (current.disposed) return;

    const children = current.children;
    if (children) {
      // Snapshot because mount callbacks may create or dispose child owners.
      for (const child of [...children]) flushTree(child);
    }

    if (current.mounted || current.disposed) return;
    current.mounted = true;

    const mounts = current.mounts;
    current.mounts = undefined;

    if (mounts) {
      for (const callback of mounts) {
        try {
          const cleanup = runWithOwner(current, callback);
          if (typeof cleanup === "function") registerOwnerCleanup(current, cleanup);
        } catch (error) {
          errors.push(error);
        }
      }
    }
  };

  try {
    while (pendingMountRoots.length) {
      const root = pendingMountRoots.shift()!;
      flushTree(root);
    }
  } finally {
    mountFlushDepth--;
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[vynn/core] Multiple onMount callbacks failed.");
  }
}

export function onCleanup(callback: () => void): () => void {
  return registerCleanup(callback);
}

export function disposeOwner(owner: Owner): void {
  if (owner.disposed) return;
  owner.disposed = true;
  owner.disposing = true;

  const errors: unknown[] = [];
  owner.mounts = undefined;

  const children = owner.children;

  if (children) {
    while (children.length > 0) {
      const child = children[children.length - 1];
      try {
        disposeOwner(child);
      } catch (error) {
        errors.push(error);
      }
    }
    owner.children = undefined;
  }

  const cleanups = owner.cleanups;
  owner.cleanups = undefined;

  if (cleanups) {
    for (let index = cleanups.length - 1; index >= 0; index--) {
      try {
        cleanups[index]();
      } catch (error) {
        errors.push(error);
      }
    }
  }

  const parent = owner.parent;
  if (parent?.children) {
    const index = parent.children.indexOf(owner);
    if (index !== -1) parent.children.splice(index, 1);
  }

  owner.parent = null;
  owner.context = undefined;
  owner.disposing = false;

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[vynn/core] Multiple owner cleanups failed.");
  }
}

export function createRoot<T>(callback: (dispose: () => void) => T): T {
  const owner = createOwner(null);
  const dispose = () => disposeOwner(owner);

  try {
    return runWithOwner(owner, () => callback(dispose));
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }
}
