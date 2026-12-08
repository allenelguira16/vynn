import type { JSX } from "../types/jsx";
import { getOwner, runWithOwner } from "../life-cycle/owner";
import { getAsyncBoundary, setAsyncBoundary } from "../context/boundaries";
import { $cmpnt } from "../render/component";
import { $if } from "../render/flow";
import { $state } from "../reactivity/state";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { createSSRAsync, resolveSSRNodes } from "../server/nodes";

function evaluate(value: unknown): unknown {
  if (typeof value === "function") return evaluate((value as () => unknown)());
  if (Array.isArray(value)) return value.map(evaluate);
  return value;
}

export type AwaitProps = {
  fallback?: JSX.Element;
  suspense?: boolean;
  children?: JSX.Element;
};

export const Await = $cmpnt(function Await(props: AwaitProps): JSX.Element {
  if (import.meta.env.SSR) {
    const owner = getOwner();
    const children = () => owner
      ? runWithOwner(owner, () => resolveSSRNodes(evaluate(props.children)))
      : resolveSSRNodes(evaluate(props.children));
    const fallback = () => owner
      ? runWithOwner(owner, () => resolveSSRNodes(evaluate(props.fallback)))
      : resolveSSRNodes(evaluate(props.fallback));

    try {
      return children() as unknown as JSX.Element;
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;

      return createSSRAsync(
        fallback,
        children,
        [cause.promise]
      ) as unknown as JSX.Element;
    }
  }

  const owner = getOwner();
  if (!owner) throw new Error("[vynn/core] Await requires an active component owner.");

  const parentBoundary = getAsyncBoundary(owner.parent);
  const pending = $state(false);
  const retryRevision = $state(0);
  const pendingPromises = new Set<Promise<unknown>>();
  let resolved = false;

  const handlePending = (promise: Promise<unknown>) => {
    if (resolved && !props.suspense) return;
    if (pendingPromises.has(promise)) return;

    pendingPromises.add(promise);
    pending.value = true;

    const settle = () => {
      pendingPromises.delete(promise);
      if (pendingPromises.size === 0) {
        pending.value = false;
        retryRevision.value++;
      } else {
        pending.value = true;
      }
    };

    void promise.then(settle, settle);
  };

  setAsyncBoundary(owner, handlePending);

  return $if(
    () => pending.value,
    () => {
      const fallbackOwner = getOwner();
      if (fallbackOwner) setAsyncBoundary(fallbackOwner, parentBoundary);
      return evaluate(props.fallback) as JSX.Element;
    },
    () => {
      void retryRevision.value;
      const content = evaluate(props.children);
      resolved = true;
      return content as JSX.Element;
    },
    { keepAlive: true }
  );
});
