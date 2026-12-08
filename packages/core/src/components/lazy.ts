import type { JSX } from "../types/jsx";
import { $cmpnt } from "../render/component";
import { $computed } from "../reactivity/computed";
import { registerSSRModule } from "../context/ssr-modules";

export type LazyComponent<P = Record<string, unknown>> = (props?: P) => JSX.Element;

export function lazy(
  loader: () => Promise<Record<string, unknown>>,
  namedExport = "default",
  moduleId?: string
): LazyComponent {
  let modulePromise: Promise<LazyComponent> | undefined;
  let resolved: LazyComponent | undefined;

  const load = (): LazyComponent | Promise<LazyComponent> => {
    if (resolved) return resolved;

    if (!modulePromise) {
      modulePromise = loader()
        .then(module => {
          const component = module[namedExport];

          if (typeof component !== "function") {
            throw new Error(
              "[vynn/core] lazy() export " + JSON.stringify(namedExport) + " is not a component."
            );
          }

          resolved = component as LazyComponent;
          return resolved;
        })
        .catch(error => {
          modulePromise = undefined;
          throw error;
        });
    }

    return modulePromise;
  };

  return $cmpnt(function LazyComponentWrapper(props: Record<string, unknown> = {}): JSX.Element {
    if (import.meta.env.SSR) registerSSRModule(moduleId);

    const component = $computed(load);

    // Keep the component read lazy so an enclosing Await can catch its pending read.
    return (() => component.value(props)) as unknown as JSX.Element;
  }) as LazyComponent;
}
