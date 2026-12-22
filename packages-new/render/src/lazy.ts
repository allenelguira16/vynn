import {
  $computed,
  $renderEffectInternal,
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner
} from "@vynn-new/reactivity";
import type { RenderValue } from "./dom/nodes.js";
import { createContentSlotFromAnchor } from "./dom/slots.js";
import {
  createHydrationCursorForRange,
  claimHydrationRange,
  getHydrationCursor,
  withHydrationCursor
} from "./hydration/cursor.js";
import { renderComponent } from "./blocks/component.js";

type AnyComponent = (props: any) => RenderValue;
type ComponentExport<M extends Record<string, unknown>, K extends keyof M> =
  M[K] extends AnyComponent ? M[K] : never;

/** A cached dynamic component declaration with per-instance hydration ranges. */
export function lazy<M extends Record<string, unknown>, K extends keyof M>(
  loader: () => Promise<M>,
  namedExport: K,
  moduleId?: string
): ComponentExport<M, K>;
export function lazy<M extends Record<string, unknown> & { default: AnyComponent }>(
  loader: () => Promise<M>,
  namedExport?: undefined,
  moduleId?: string
): M["default"];
export function lazy<
  M extends Record<string, unknown>,
  K extends keyof M = "default" & keyof M
>(
  loader: () => Promise<M>,
  namedExport = "default" as K,
  _moduleId?: string
): ComponentExport<M, K> {
  type Component = ComponentExport<M, K>;
  let resolvedComponent: Component | undefined;
  let componentPromise: Promise<Component> | undefined;

  const loadComponent = (): Promise<Component> => {
    if (resolvedComponent) return Promise.resolve(resolvedComponent);
    if (!componentPromise) {
      componentPromise = Promise.resolve()
        .then(loader)
        .then(module => {
          const component = module[namedExport] as Component | undefined;
          if (typeof component !== "function") {
            throw new Error(
              '[Vynn] lazy() export "' + String(namedExport) + '" is not a component.'
            );
          }
          resolvedComponent = component;
          return component;
        })
        .catch(error => {
          componentPromise = undefined;
          throw error;
        });
    }
    return componentPromise;
  };

  const LazyComponent = function LazyComponent(
    props: Parameters<Component>[0]
  ): RenderValue {
    const parent = getOwner();
    if (!parent) throw new Error("[Vynn] lazy() requires an active render scope.");

    const owner = createOwner(parent);
    const id = owner.identityID;
    const startData = "vynn:lazy:" + id;
    let fragment: DocumentFragment;

    try {
      const cursor = getHydrationCursor();
      const claimed = cursor ? claimHydrationRange(cursor, "vynn:lazy:") : null;
      if (claimed) {
        fragment = claimed.fragment;
      } else {
        fragment = document.createDocumentFragment();
        fragment.append(
          document.createComment(startData),
          document.createComment("/" + startData)
        );
      }

      const start = (claimed?.start ??
        Array.from(fragment.childNodes).find(node =>
          node.nodeType === 8 && (node as Comment).data === startData
        )) as Comment | undefined;
      if (!start) throw new Error("[Vynn] Failed to create a lazy range.");

      const slot = runWithOwner(owner, () => createContentSlotFromAnchor(start));
      const component = runWithOwner(owner, () =>
        $computed(() => resolvedComponent ?? loadComponent())
      );
      let hydrateFirstRender = claimed !== null;

      runWithOwner(owner, () => {
        $renderEffectInternal(() => {
          const render = (): RenderValue =>
            renderComponent(component.value, props);

          if (hydrateFirstRender) {
            withHydrationCursor(
              createHydrationCursorForRange(slot.range.start, slot.range.end),
              () => slot.set(render)
            );
            hydrateFirstRender = false;
          } else {
            slot.set(render);
          }
        });
      });

      return fragment;
    } catch (error) {
      if (!owner.disposed) disposeOwner(owner);
      throw error;
    }
  };

  Object.defineProperty(LazyComponent, "preload", {
    value: () => resolvedComponent ? undefined : loadComponent()
  });
  return LazyComponent as ComponentExport<M, K>;
}
