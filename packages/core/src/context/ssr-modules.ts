import { getOwner, getOwnerContextMap, type Owner } from "../life-cycle/owner";

const SSR_MODULES = Symbol.for("@vynn/core.ssr-modules");

function rootOwner(owner: Owner): Owner {
  let current = owner;
  while (current.parent) current = current.parent;
  return current;
}

/** Creates the request-scoped module set attached to the render owner. */
export function initializeSSRModuleContext(owner: Owner): Set<string> {
  const context = getOwnerContextMap(rootOwner(owner));
  const existing = context.get(SSR_MODULES);

  if (existing instanceof Set) return existing as Set<string>;

  const modules = new Set<string>();
  context.set(SSR_MODULES, modules);
  return modules;
}

/** Records a lazy module against the current request, including nested owners. */
export function registerSSRModule(moduleId: string | undefined): void {
  if (!moduleId) return;

  let owner = getOwner();

  while (owner) {
    const modules = owner.context?.get(SSR_MODULES);

    if (modules instanceof Set) {
      (modules as Set<string>).add(moduleId);
      return;
    }

    owner = owner.parent;
  }
}
