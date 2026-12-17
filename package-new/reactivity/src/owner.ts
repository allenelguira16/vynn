export type OwnerCleanup = (() => void) | { dispose(): void };

export interface Owner {
  parent: Owner | null;
  children?: Owner[];
  cleanups?: OwnerCleanup[];
  mounts?: Array<() => void | (() => void)>;
  context?: Map<symbol, unknown>;
  disposed?: boolean;
  disposing?: boolean;
  onDispose?: () => void;
  errorHandler?: OwnerErrorHandler;
}

export type OwnerErrorHandler = (error: unknown) => void | boolean;

let activeOwner: Owner | null = null;

export function getOwner(): Owner | null {
  return activeOwner;
}

export function createOwner(parent: Owner | null = getOwner()): Owner {
  const owner: Owner = { parent: null };
  attachOwnerNode(owner, parent);
  return owner;
}

/** Attach an existing graph node as an Owner, avoiding a lifecycle wrapper. */
export function attachOwnerNode<T extends Owner>(
  owner: T,
  parent: Owner | null = getOwner(),
): T {
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/reactivity]: Cannot attach a disposed Owner.");
  }
  if (parent?.disposed || parent?.disposing) {
    throw new Error("[vynn/reactivity]: Cannot attach to a disposed Owner.");
  }
  if (owner.parent === parent && (!parent || parent.children?.includes(owner))) return owner;

  if (owner.parent) {
    const siblings = owner.parent.children;
    const index = siblings?.indexOf(owner) ?? -1;
    if (index >= 0) siblings!.splice(index, 1);
  }
  owner.parent = parent;
  if (parent) (parent.children ??= []).push(owner);
  return owner;
}

export function runWithOwner<T>(owner: Owner | null, callback: () => T): T {
  const previous = activeOwner;
  activeOwner = owner;
  try {
    return callback();
  } finally {
    activeOwner = previous;
  }
}

export function bindOwner<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
  owner: Owner | null = getOwner(),
): (...args: Args) => Result {
  return (...args) => runWithOwner(owner, () => callback(...args));
}

export function getOwnerChildren(owner: Owner): Owner[] {
  return (owner.children ??= []);
}

export function getOwnerCleanups(owner: Owner): OwnerCleanup[] {
  return (owner.cleanups ??= []);
}

export function getOwnerMounts(owner: Owner): Array<() => void | (() => void)> {
  return (owner.mounts ??= []);
}

export function getOwnerContextMap(owner: Owner): Map<symbol, unknown> {
  return (owner.context ??= new Map());
}

function disposeOwnerChildren(owner: Owner, errors: unknown[]): void {
  const children = owner.children;
  if (!children?.length) return;

  // A child's cleanup may dispose one of its siblings. Iterate a detached
  // snapshot so those removals cannot shift the indexes of this traversal.
  const ownedChildren = children.splice(0, children.length);
  for (let index = ownedChildren.length - 1; index >= 0; index--) {
    try { disposeOwner(ownedChildren[index]!); } catch (cause) { errors.push(cause); }
  }
}

/**
 * Clears work created by the previous execution of a computation Owner while
 * keeping the computation node itself alive for its next run.
 */
export function cleanupOwnerRun(owner: Owner): void {
  const errors: unknown[] = [];
  disposeOwnerChildren(owner, errors);

  const cleanups = owner.cleanups;
  if (cleanups?.length) {
    const callbacks = cleanups.splice(0);
    for (let index = callbacks.length - 1; index >= 0; index--) {
      const cleanup = callbacks[index]!;
      try {
        runWithOwner(owner, () => {
          if (typeof cleanup === "function") cleanup();
          else cleanup.dispose();
        });
      } catch (cause) { errors.push(cause); }
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[vynn/reactivity]: Errors occurred while cleaning up an Owner run.");
  }
}

export function disposeOwner(owner: Owner): void {
  if (owner.disposed || owner.disposing) return;
  owner.disposing = true;
  const errors: unknown[] = [];

  disposeOwnerChildren(owner, errors);

  try { owner.onDispose?.(); } catch (cause) { errors.push(cause); }
  delete owner.onDispose;

  const cleanups = owner.cleanups;
  if (cleanups) {
    for (let index = cleanups.length - 1; index >= 0; index--) {
      const cleanup = cleanups[index]!;
      try {
        runWithOwner(owner, () => {
          if (typeof cleanup === "function") cleanup();
          else cleanup.dispose();
        });
      } catch (cause) { errors.push(cause); }
    }
    cleanups.length = 0;
  }

  owner.mounts?.splice(0);
  owner.context?.clear();
  if (owner.parent) {
    const siblings = owner.parent.children;
    const index = siblings?.indexOf(owner) ?? -1;
    if (index >= 0) siblings!.splice(index, 1);
  }
  owner.parent = null;
  owner.disposing = false;
  owner.disposed = true;

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[vynn/reactivity]: Errors occurred while disposing an Owner.");
  }
}


/**
 * Installs a framework- or host-provided error boundary on an Owner.
 * Returning false declines the error and continues searching ancestors.
 */
export function setOwnerErrorHandler(
  owner: Owner,
  handler: OwnerErrorHandler | undefined,
): void {
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/reactivity]: Cannot configure error handling on a disposing Owner.");
  }
  owner.errorHandler = handler;
}

/** Routes a runtime error through the nearest Owner error handler. */
export function reportOwnerError(owner: Owner | null, initialError: unknown): void {
  let current = owner;
  let error = initialError;

  while (current) {
    const handler = current.errorHandler;
    if (handler) {
      try {
        const handled = runWithOwner(current, () => handler(error));
        if (handled !== false) return;
      } catch (cause) {
        error = cause;
      }
    }
    current = current.parent;
  }

  throw error;
}
