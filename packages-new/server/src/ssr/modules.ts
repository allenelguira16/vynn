import {
  getOwner,
  getOwnerContext,
  setOwnerContext
} from "@vynn-new/reactivity";

const SSR_MODULES = Symbol("vynn.ssr.modules");

/** Attach the current render's module set to its root Owner. */
export function initializeSsrModuleContext(modules: Set<string>): void {
  if (!getOwner()) {
    throw new Error("[Vynn] SSR module registration requires an active Owner.");
  }
  if (getOwnerContext<Set<string>>(SSR_MODULES)) return;
  setOwnerContext(SSR_MODULES, modules);
}

/** Record a module reached by this SSR render. */
export function registerSsrModule(moduleId: string | undefined): void {
  if (!moduleId) return;
  getOwnerContext<Set<string>>(SSR_MODULES)?.add(moduleId);
}
