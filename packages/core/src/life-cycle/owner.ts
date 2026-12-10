export interface Owner {
  parent: Owner | null;
  readonly children?: readonly Owner[];
  cleanups?: Array<(() => void) | undefined>;
  mounts?: Array<() => void | (() => void)>;
  context?: Map<string | symbol, unknown>;
  mounted?: boolean;
  disposing?: boolean;
  disposed: boolean;
}

const FIRST_CHILD = Symbol("vynn.core.first-child");
const LAST_CHILD = Symbol("vynn.core.last-child");
const PREVIOUS_SIBLING = Symbol("vynn.core.previous-sibling");
const NEXT_SIBLING = Symbol("vynn.core.next-sibling");
const CHILD_COUNT = Symbol("vynn.core.child-count");
const NEEDS_MOUNT = Symbol("vynn.core.needs-mount");

type InternalOwner = Owner & {
  [FIRST_CHILD]?: InternalOwner;
  [LAST_CHILD]?: InternalOwner;
  [PREVIOUS_SIBLING]?: InternalOwner;
  [NEXT_SIBLING]?: InternalOwner;
  [CHILD_COUNT]: number;
  [NEEDS_MOUNT]: boolean;
};

function markNeedsMount(owner: Owner): void {
  let current = owner as InternalOwner | null;

  while (current && !current[NEEDS_MOUNT]) {
    current[NEEDS_MOUNT] = true;
    current = current.parent as InternalOwner | null;
  }
}

function getChildren(this: InternalOwner): readonly Owner[] | undefined {
  if (this[CHILD_COUNT] === 0) return undefined;

  const children: Owner[] = [];
  let child = this[FIRST_CHILD];

  while (child) {
    children.push(child);
    child = child[NEXT_SIBLING];
  }

  return children;
}

const CHILDREN_PROPERTY: PropertyDescriptor = {
  configurable: false,
  enumerable: true,
  get: getChildren
};

export function hasOwnerChildren(owner: Owner): boolean {
  return ((owner as InternalOwner)[CHILD_COUNT] ?? 0) > 0;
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

  const owner = {
    parent,
    disposed: false
  } as InternalOwner;

  Object.defineProperty(owner, "children", CHILDREN_PROPERTY);

  owner[CHILD_COUNT] = 0;
  owner[NEEDS_MOUNT] = true;

  if (parent) {
    const parentOwner = parent as InternalOwner;
    const previous = parentOwner[LAST_CHILD];

    owner[PREVIOUS_SIBLING] = previous;
    if (previous) previous[NEXT_SIBLING] = owner;
    else parentOwner[FIRST_CHILD] = owner;

    parentOwner[LAST_CHILD] = owner;
    parentOwner[CHILD_COUNT]++;
    markNeedsMount(parent);
  }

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

  const cleanups = (owner.cleanups ??= []);
  const index = cleanups.push(callback) - 1;

  // A slot can be cleared directly, including while disposeOwner is walking
  // the array. This avoids a wrapper closure and an indexOf/splice on removal.
  return () => {
    cleanups[index] = undefined;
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
  markNeedsMount(owner);
}

export function flushOwnerMounts(owner: Owner | null): void {
  if (!owner || owner.disposed) return;

  const internal = owner as InternalOwner;
  // Owner creation propagates this bit through the ancestor chain. Once a
  // subtree has completed its first mount pass, later DOM commits can skip it
  // without allocating a child snapshot or walking every mounted descendant.
  if (!internal[NEEDS_MOUNT]) return;

  pendingMountRoots.push(owner);
  if (mountFlushDepth > 0) return;

  mountFlushDepth++;

  const errors: unknown[] = [];

  const flushTree = (current: Owner): void => {
    const currentInternal = current as InternalOwner;
    if (current.disposed || !currentInternal[NEEDS_MOUNT]) return;

    // Clear before descending. Creating an owner during a mount callback marks
    // this node and its ancestors again, preserving work for a later commit.
    currentInternal[NEEDS_MOUNT] = false;

    // The getter returns a snapshot so mount callbacks may safely create or
    // dispose siblings without changing this traversal.
    const children = current.children;
    if (children) {
      for (const child of children) flushTree(child);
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

function detachOwner(owner: Owner): void {
  const internal = owner as InternalOwner;
  const parent = owner.parent as InternalOwner | null;
  if (!parent) return;

  const previous = internal[PREVIOUS_SIBLING];
  const next = internal[NEXT_SIBLING];

  if (previous) previous[NEXT_SIBLING] = next;
  else parent[FIRST_CHILD] = next;

  if (next) next[PREVIOUS_SIBLING] = previous;
  else parent[LAST_CHILD] = previous;

  parent[CHILD_COUNT]--;
  internal[PREVIOUS_SIBLING] = undefined;
  internal[NEXT_SIBLING] = undefined;
  owner.parent = null;
}

export function disposeOwner(owner: Owner): void {
  if (owner.disposed) return;
  owner.disposed = true;
  owner.disposing = true;

  let errors: unknown[] | undefined;
  owner.mounts = undefined;

  const internal = owner as InternalOwner;
  internal[NEEDS_MOUNT] = false;
  // Always take the current last child. A cleanup may dispose another
  // sibling, which updates this linked list while this loop is running.
  while (internal[LAST_CHILD]) {
    const child = internal[LAST_CHILD]!;

    try {
      disposeOwner(child);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  internal[FIRST_CHILD] = undefined;
  internal[LAST_CHILD] = undefined;
  internal[CHILD_COUNT] = 0;

  const cleanups = owner.cleanups;
  owner.cleanups = undefined;

  if (cleanups) {
    const previousOwner = activeOwner;
    activeOwner = owner;

    try {
      for (let index = cleanups.length - 1; index >= 0; index--) {
        const cleanup = cleanups[index];
        cleanups[index] = undefined;
        if (!cleanup) continue;

        try {
          cleanup();
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    } finally {
      activeOwner = previousOwner;
    }
  }

  detachOwner(owner);
  owner.context = undefined;
  owner.disposing = false;

  if (errors?.length === 1) throw errors[0];
  if (errors && errors.length > 1) {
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
