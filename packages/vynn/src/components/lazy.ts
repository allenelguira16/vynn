import type { JSX } from "../types/jsx";

import {
  createLazyRange,
  finishServerRenderedLazy,
  getServerRenderedLazyRange,
  getCurrentDOMNamespace,
  LAZY_END_SSR_MARKER,
  LAZY_START_SSR_MARKER,
  resolveSSRChild,
  withDOMNamespace,
  withServerRenderedLazy,
} from "@vynn/render";

import { createOwner, disposeOwner, getOwner, runWithOwner } from "@vynn/reactivity";
import { regsterAsyncGetterFromLazy } from "./lazy-metadata";
import { registerSsrModule } from "@vynn/render";
import { $computed } from "@vynn/reactivity";
import { $cmpnt } from "@vynn/render";
import { createSSRComment } from "@vynn/render";

type AnyComponent = (props: never) => JSX.Element;

type ComponentExport<
  M extends Record<string, unknown>,
  K extends keyof M,
> = M[K] extends AnyComponent ? M[K] : never;

/**
 * Lazily loads a component.
 *
 * The module-loading promise is shared across all instances created
 * from this lazy declaration. Each instance retains its own eager $computed
 * value so Vynn's existing Await and hydration integration remain intact.
 */
export function lazy<M extends Record<string, unknown>, K extends keyof M>(
  loader: () => Promise<M>,
  namedExport: K,
  moduleId?: string,
): ComponentExport<M, K>;
export function lazy<M extends Record<string, unknown> & { default: AnyComponent }>(
  loader: () => Promise<M>,
  namedExport?: undefined,
  moduleId?: string,
): M["default"];
export function lazy<M extends Record<string, unknown>, K extends keyof M = "default" & keyof M>(
  loader: () => Promise<M>,
  namedExport = "default" as K,
  moduleId?: string,
): ComponentExport<M, K> {
  type Component = ComponentExport<M, K>;

  let resolvedComponent: Component | undefined;
  let componentPromise: Promise<Component> | undefined;

  async function loadComponent(): Promise<Component> {
    if (resolvedComponent) return resolvedComponent;

    if (!componentPromise) {
      componentPromise = loader()
        .then((module) => {
          const component = module[namedExport] as Component | undefined;

          if (typeof component !== "function") {
            throw new Error(`[vynn]: lazy() export "${String(namedExport)}" is not a component.`);
          }

          resolvedComponent = component;
          return component;
        })
        .catch((error: unknown) => {
          componentPromise = undefined;
          throw error;
        });
    }

    return componentPromise;
  }

  const LazyComponent = $cmpnt(function LazyComponent(
    props: Parameters<Component>[0],
  ): JSX.Element {
    const parentOwner = getOwner();

    if (!parentOwner) {
      throw new Error("[vynn]: lazy() requires an active render scope.");
    }

    // A lazy range is a structural identity boundary. Giving it an Owner keeps
    // nested lazy IDs under this range instead of allocating them as siblings
    // whose IDs depend on async module resolution order.
    const runtimeOwner = createOwner(parentOwner);
    const lazyID = runtimeOwner.id;

    if (lazyID === undefined) {
      disposeOwner(runtimeOwner);
      throw new Error("[vynn]: lazy() requires an active render scope.");
    }

    return runWithOwner(runtimeOwner, () => {
      if (import.meta.env.SSR) {
        registerSsrModule(moduleId);
        regsterAsyncGetterFromLazy(loadComponent);
        const component = $computed(loadComponent);

        const namespace = getCurrentDOMNamespace();
        return resolveSSRChild(() =>
          withDOMNamespace(namespace, () => [
            createSSRComment(`${LAZY_START_SSR_MARKER}:${lazyID}`),
            component.value(props),
            createSSRComment(`${LAZY_END_SSR_MARKER}:${lazyID}`),
          ] as JSX.Element),
        ) as unknown as JSX.Element;
      }

      const existingRange = getServerRenderedLazyRange(lazyID);

      // Route transitions can preload a destination module before replacing the
      // current view. Render that resolved component synchronously so the new
      // outlet does not briefly mount as an empty lazy range.
      if (resolvedComponent && !existingRange) {
        return resolvedComponent(props);
      }

      regsterAsyncGetterFromLazy(loadComponent);

      const component = $computed(loadComponent);

      return withServerRenderedLazy(lazyID, () =>
        createLazyRange(
          () => component.value(props),
          existingRange,
          () => finishServerRenderedLazy(lazyID),
        ),
      );
    });
  });

  // Routers can wait for the module before committing a route transition.
  // Keep this out of the public component type; it is an internal capability.
  Object.defineProperty(LazyComponent, "preload", {
    // Avoid scheduling an asynchronous transition when this module is already
    // available. Warm route navigation can then publish its match branch
    // synchronously.
    value: () => (resolvedComponent ? undefined : loadComponent()),
  });

  return LazyComponent as Component;
}
