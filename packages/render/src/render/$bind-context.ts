import {
  getExplicitOwnerContextScope,
  getOwner,
  getOwnerContextScope,
  runWithOwnerContext,
} from "@vynn/reactivity";

/**
 * The compiler emits ordinary accessors in fragment child arrays. A component
 * records the Provider lookup scope for those functions here, without changing
 * their generated shape or wrapping them in another runtime helper.
 */
const childAccessorContexts = new WeakMap<Function, ReturnType<typeof getOwnerContextScope> | null>();

export function bindChildAccessors<T>(value: T): T {
  // Prefer the active Owner so a nested Provider supersedes any outer
  // explicitly captured context scope. The context lookup runtime can fall
  // back to the explicit scope when this Owner is not part of its ancestry.
  const owner = getOwner() ?? getExplicitOwnerContextScope() ?? getOwnerContextScope() ?? null;

  const visit = (child: unknown): void => {
    if (typeof child === "function") {
      if (!childAccessorContexts.has(child)) {
        childAccessorContexts.set(child, owner);
      }
      return;
    }

    if (Array.isArray(child)) {
      for (const item of child) visit(item);
    }
  };

  visit(value);
  return value;
}

export function runChildAccessor<T>(accessor: () => T): T {
  if (!childAccessorContexts.has(accessor)) return accessor();
  return runWithOwnerContext(childAccessorContexts.get(accessor) ?? null, accessor);
}
