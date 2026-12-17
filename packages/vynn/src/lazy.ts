import { getOwner } from "@vynn/reactivity";
import { NotReadyError } from "@vynn/reactivity/internal";
import type { Renderable, RenderNode } from "@vynn/render";
import {
  getRenderHost,
  getRenderInvocationID,
  withRenderOwnerResourceScope,
} from "@vynn/render/internal";

type AnyComponent = (props: never) => Renderable;

export type ComponentExport<
  Module extends Record<string, unknown>,
  Name extends keyof Module,
> = Module[Name] extends AnyComponent ? Module[Name] : never;

/**
 * Lazily loads a component module. The module promise is shared by every
 * instance created from this lazy declaration. Each rendered instance receives
 * a stable structural SSR range so its client hydration claims stay isolated.
 */
export function lazy<Module extends Record<string, unknown>, Name extends keyof Module>(
  loader: () => Promise<Module>,
  namedExport: Name,
  moduleId?: string,
): ComponentExport<Module, Name>;

export function lazy<
  Module extends Record<string, unknown> & { default: AnyComponent },
>(
  loader: () => Promise<Module>,
  namedExport?: undefined,
  moduleId?: string,
): Module["default"];

export function lazy<
  Module extends Record<string, unknown>,
  Name extends keyof Module = "default" & keyof Module,
>(
  loader: () => Promise<Module>,
  namedExport = "default" as Name,
  moduleId?: string,
): ComponentExport<Module, Name> {
  type Component = ComponentExport<Module, Name>;
  type ComponentProps = Component extends (props: infer Props) => unknown
    ? Props
    : never;

  const invocationToken = {};
  let resolvedComponent: Component | undefined;
  let componentPromise: Promise<Component> | undefined;
  let loadError: unknown;
  let hasLoadError = false;

  const loadComponent = (): Promise<Component> => {
    if (resolvedComponent) return Promise.resolve(resolvedComponent);
    if (hasLoadError) return Promise.reject(loadError);

    if (!componentPromise) {
      let modulePromise: Promise<Module>;
      try {
        // Match the established Vynn contract: begin loading on the first
        // render, rather than deferring the loader invocation to a microtask.
        modulePromise = loader();
      } catch (cause) {
        modulePromise = Promise.reject(cause);
      }

      componentPromise = Promise.resolve(modulePromise).then(module => {
          const component = module[namedExport] as Component | undefined;
          if (typeof component !== "function") {
            throw new Error(
              `[vynn]: lazy() export "${String(namedExport)}" is not a component.`,
            );
          }
          resolvedComponent = component;
          return component;
        })
        .catch((error: unknown) => {
          hasLoadError = true;
          loadError = error;
          componentPromise = undefined;
          throw error;
        });

      // Await consumes the promise through NotReadyError. This side handler
      // also prevents an unhandled rejection when lazy is rendered without an
      // enclosing Await boundary.
      void componentPromise.catch(() => undefined);
    }

    return componentPromise;
  };

  const LazyComponent = (props: ComponentProps): Renderable => {
    const owner = getOwner();
    if (!owner) {
      throw new Error("[vynn]: lazy() requires an active render Owner.");
    }

    const host = getRenderHost();
    const modulePrefix = moduleId
      ? "module:" + encodeURIComponent(moduleId)
      : undefined;
    const lazyID = getRenderInvocationID(invocationToken, modulePrefix);
    if (typeof window !== "undefined") {
      const debug = (window as Window & {
        __vynnE2EDebug?: {
          lazyIDs: Array<{ moduleId: string | undefined; lazyID: string }>;
        };
      }).__vynnE2EDebug;
      debug?.lazyIDs.push({ moduleId, lazyID });
    }

    if (moduleId && host.platform === "server") {
      host.server?.registerModule(moduleId);
    }

    if (hasLoadError) throw loadError;

    const renderResolvedComponent = (): RenderNode[] => {
      if (!resolvedComponent) throw new NotReadyError(loadComponent());

      const render = () =>
        host.resolveChildren(() => resolvedComponent!(props as never));

      // The loaded component's compiled wrapper allocates its resource scope
      // from this Owner. Give it a module-stable identity so async snapshots
      // match even when server and browser create different intermediate
      // Owner trees.
      return moduleId
        ? withRenderOwnerResourceScope(owner, lazyID, render)
        : render();
    };

    if (host.platform === "server") {
      const content = renderResolvedComponent();
      return [
        host.nodes.createComment("vynn:lazy:start:" + lazyID),
        ...content,
        host.nodes.createComment("vynn:lazy:end:" + lazyID),
      ];
    }

    if (host.hydration) {
      // Enter the SSR range before checking whether the module has loaded.
      // If this throws NotReadyError, the range remains registered and the
      // retry can claim its existing DOM after the root hydration pass ends.
      return host.hydration.withLazyRange(lazyID, renderResolvedComponent);
    }

    if (!resolvedComponent) throw new NotReadyError(loadComponent());
    return moduleId
      ? withRenderOwnerResourceScope(owner, lazyID, () =>
          resolvedComponent!(props as never),
        )
      : resolvedComponent(props as never);
  };

  Object.defineProperty(LazyComponent, "preload", {
    value: loadComponent,
  });

  return LazyComponent as ComponentExport<Module, Name>;
}
