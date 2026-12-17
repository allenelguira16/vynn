import { getOwner, untrack } from "@vynn/reactivity";
import {
  runOwnerMountCallbacks,
  takeOwnerMounts,
} from "@vynn/reactivity/internal";
import {
  createRenderResourceScopeRunner,
  getRenderOwnerResourceScope,
  getRenderHost,
} from "./host";

export type RenderComponent<Props = Record<string, unknown>, Result = unknown> =
  (props: Props) => Result;

/**
 * Wrap a compiler component without allocating a second Owner.
 *
 * Mount callbacks registered during this invocation are extracted from the
 * shared Owner and scheduled by the client host after the component is mounted.
 * Server rendering discards those callbacks, matching Vynn's lifecycle rules.
 */
export function $cmpnt<Props, Result>(
  component: RenderComponent<Props, Result>,
): RenderComponent<Props, Result> {
  return function VynnComponent(props: Props): Result {
    const owner = getOwner();
    if (!owner) {
      throw new Error("[vynn/render]: A compiled component must execute inside a render Owner.");
    }

    const mountStart = owner.mounts?.length ?? 0;
    let completed = false;

    try {
      const scopeId = getRenderOwnerResourceScope(owner, true);
      if (typeof window !== "undefined") {
        const debug = (window as Window & {
          __vynnE2EDebug?: { componentScopes: string[] };
        }).__vynnE2EDebug;
        debug?.componentScopes.push(scopeId);
      }
      const runInResourceScope = createRenderResourceScopeRunner(scopeId);
      const result = runInResourceScope(() => untrack(() => component(props)));
      completed = true;
      return result;
    } finally {
      const callbacks = takeOwnerMounts(owner, mountStart);
      if (completed && callbacks.length > 0) {
        const host = getRenderHost();
        if (host.platform === "client") {
          host.lifecycle.afterHydration(
            () => runOwnerMountCallbacks(owner, callbacks),
            "current",
          );
        }
      }
    }
  };
}
