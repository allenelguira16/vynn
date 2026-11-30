import {
  allocateOwnerIdentityID,
  appendOwnerIdentityID,
  getOwner,
  getOwnerIdentityID,
  type Owner,
} from "../../life-cycle/owner";

type ResourceScope = {
  root: Owner;
  id: string;
  next: number;
};

const activeResourceScopes: ResourceScope[] = [];
const resourceIDs = new WeakMap<Owner, WeakMap<object, string>>();

function getRootOwner(owner: Owner | null): Owner | undefined {
  if (!owner) return undefined;

  let root = owner;
  while (root.parent) root = root.parent;
  return root;
}

/** Allocate one deterministic resource slot without loading the async registry. */
export function allocateAsyncResourceID(owner = getOwner()): string | undefined {
  const root = getRootOwner(owner);
  if (!owner || !root) return undefined;

  const scope = activeResourceScopes[activeResourceScopes.length - 1];
  if (scope?.root === root) {
    return appendOwnerIdentityID(scope.id, scope.next++);
  }

  return allocateOwnerIdentityID(owner);
}

/** Preview the next resource slot without reserving it. */
export function peekAsyncResourceID(owner = getOwner()): string | undefined {
  const root = getRootOwner(owner);
  if (!owner || !root) return undefined;

  const scope = activeResourceScopes[activeResourceScopes.length - 1];
  if (scope?.root === root) {
    return appendOwnerIdentityID(scope.id, scope.next);
  }

  const identityOwner = owner.identityOwner ?? owner;
  const identityID = getOwnerIdentityID(identityOwner);
  return identityID === undefined
    ? undefined
    : appendOwnerIdentityID(identityID, identityOwner.nodeCount);
}

/** Keep one resource object's hydration identity stable within each render root. */
export function allocateAsyncResourceIDFor(
  resource: object,
  owner = getOwner(),
): string | undefined {
  const root = getRootOwner(owner);
  if (!owner || !root) return undefined;

  let rootResources = resourceIDs.get(root);
  if (!rootResources) {
    rootResources = new WeakMap();
    resourceIDs.set(root, rootResources);
  }

  const existing = rootResources.get(resource);
  if (existing !== undefined) return existing;

  const resourceID = allocateAsyncResourceID(owner);
  if (resourceID !== undefined) rootResources.set(resource, resourceID);
  return resourceID;
}

/** Run nested resource creation in a child-index scope below one resource ID. */
export function withAsyncResourceScope<T>(
  resourceID: string | undefined,
  callback: () => T,
  owner = getOwner(),
): T {
  const root = getRootOwner(owner);
  if (!root || resourceID === undefined) return callback();

  const scope: ResourceScope = { root, id: resourceID, next: 0 };
  activeResourceScopes.push(scope);

  try {
    return callback();
  } finally {
    activeResourceScopes.pop();
  }
}

/** Create a reusable scope runner for repeated async initializer executions. */
export function createAsyncResourceScopeRunner(
  resourceID: string | undefined,
  owner = getOwner(),
): <T>(callback: () => T) => T {
  const root = getRootOwner(owner);
  if (!root || resourceID === undefined) return callback => callback();

  const scope: ResourceScope = {
    root,
    id: resourceID,
    next: 0,
  };

  return callback => {
    activeResourceScopes.push(scope);

    try {
      return callback();
    } finally {
      activeResourceScopes.pop();
    }
  };
}

/** Reset resource-object identity caching when a render root starts a new runtime. */
export function resetAsyncResourceIDs(owner = getOwner()): void {
  const root = getRootOwner(owner);
  if (root) resourceIDs.delete(root);
}
