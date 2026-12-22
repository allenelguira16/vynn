import {
  createOwner, createStateValue, disposeOwner, getOwner, getOwnerCleanups,
  runWithOwner, $renderEffectInternal, type State
} from "@vynn-new/reactivity";
import { appendValue, type RenderValue } from "../dom/nodes.js";
import { deserializeServerFunctionValue } from "@vynn-new/server-functions/serialization";
import { claimHydrationRange, getHydrationCursor } from "../hydration/cursor.js";
import { registerAsyncBoundaryHydrator } from "../hydration/async-patches.js";
import { retainedConditionalBlockFromAnchor } from "./conditional.js";
import { createContentSlot } from "../dom/slots.js";
import { retainedConditionalFragment } from "./dynamic.js";
import { enterAsyncBoundary, getErrorBoundary } from "../runtime-integration.js";

export interface AwaitRenderProps<T = unknown> {
  readonly result: T;
}

export interface AwaitProps<T = unknown> {
  readonly value?: T | PromiseLike<T>;
  /** Dependencies that re-arm the fallback when new async work starts. */
  readonly on?: () => unknown;
  readonly fallback?: RenderValue | (() => RenderValue);
  readonly catch?: (error: unknown) => RenderValue;
  readonly children?: ((scope: AwaitRenderProps<T>) => RenderValue) | RenderValue;
}

function hasRenderPropChildren<T>(props: AwaitProps<T>): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(props, "children");
  return descriptor !== undefined &&
    "value" in descriptor &&
    typeof descriptor.value === "function";
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return ((typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as PromiseLike<T>).then === "function");
}

function resolveRenderable(value: RenderValue | (() => RenderValue) | undefined): RenderValue {
  return typeof value === "function" ? (value as () => RenderValue)() : value ?? null;
}

/** Owner-scoped client Await boundary for direct promises and PendingReadError reads. */
export function Await<T = unknown>(props: AwaitProps<T>): DocumentFragment {
  const renderProp = hasRenderPropChildren(props);
  const parent = getOwner();
  const parentErrorBoundary = getErrorBoundary();
  const hydrating = getHydrationCursor() !== null;
  const owner = createOwner(parent, { identity: false });
  const pending: State<boolean> = createStateValue(false);
  const result: State<T | undefined> = createStateValue<T | undefined>(undefined);
  const error: State<unknown> = createStateValue<unknown>(undefined);
  const hasError: State<boolean> = createStateValue(false);
  const promises = new Set<PromiseLike<unknown>>();
  let initialComplete = false;
  let onInitialized = false;
  let rearmPending = false;
  let rearmVersion = 0;
  let disposed = false;
  let clientSettled = false;
  let adoptingServerResult = false;

  const consumeRearm = (): void => {
    if (!rearmPending) return;
    rearmPending = false;
    rearmVersion++;
  };

  const armOnChange = (): void => {
    rearmPending = true;
    const version = ++rearmVersion;

    if (promises.size > 0) {
      pending.value = true;
      consumeRearm();
      return;
    }

    // A dependency change that produces no async work is a no-op.
    queueMicrotask(() => {
      if (rearmVersion === version) rearmPending = false;
    });
  };

  const isCurrent = (): boolean => !disposed && !owner.disposed;
  const finishPending = (promise: PromiseLike<unknown>, rejected = false, reason?: unknown): void => {
    if (!isCurrent()) return;
    runWithOwner(owner, () => {
      promises.delete(promise);
      if (rejected) {
        error.value = reason;
        hasError.value = true;
      }
      if (promises.size === 0) {
        clientSettled = true;
        if (rejected && !pending.value) {
          // Re-arm the output branch so a failed background refresh can reveal
          // Catch even though normal Loading refreshes keep content visible.
          pending.value = true;
          queueMicrotask(() => {
            if (isCurrent() && promises.size === 0) pending.value = false;
          });
        } else {
          pending.value = false;
        }
      }
    });
  };

  const trackPending = (promise: PromiseLike<unknown>): void => {
    if (!isCurrent() || promises.has(promise)) return;
    promises.add(promise);
    if (!initialComplete || rearmPending) {
      pending.value = true;
      consumeRearm();
    }
    Promise.resolve(promise).then(
      () => finishPending(promise),
      reason => finishPending(promise, true, reason)
    );
  };

  const trackValue = (promise: PromiseLike<T>): void => {
    if (!isCurrent() || promises.has(promise)) return;
    promises.add(promise);
    if (!initialComplete || rearmPending) {
      pending.value = true;
      consumeRearm();
    }
    Promise.resolve(promise).then(
      value => {
        if (!isCurrent()) return;
        runWithOwner(owner, () => {
          result.value = value;
          error.value = undefined;
          hasError.value = false;
          promises.delete(promise);
          clientSettled = promises.size === 0;
          if (promises.size === 0) pending.value = false;
        });
      },
      reason => {
        if (!isCurrent()) return;
        runWithOwner(owner, () => {
          error.value = reason;
          hasError.value = true;
          promises.delete(promise);
          clientSettled = promises.size === 0;
          if (promises.size === 0) {
            if (!pending.value) {
              pending.value = true;
              queueMicrotask(() => {
                if (isCurrent() && promises.size === 0) pending.value = false;
              });
            } else {
              pending.value = false;
            }
          }
        });
      }
    );
  };

  const renderPropChildren = (): RenderValue => {
    const fragment = document.createDocumentFragment();
    const slot = createContentSlot(fragment);
    let firstRender = true;

    // Render-prop children receive a value snapshot. On the server-payload
    // path, the first callback claims the already-streamed nodes; later client
    // value changes use the ordinary content slot update path.
    $renderEffectInternal(() => {
      const childOwner = createOwner(getOwner(), { identity: false });
      try {
        runWithOwner(childOwner, () => {
          const render = () =>
            (props.children as (scope: AwaitRenderProps<T>) => RenderValue)({
              result: result.value as T
            });
          if (firstRender && getHydrationCursor()) {
            const claimed = render();
            appendValue(fragment, claimed, slot.range.end);
          } else {
            slot.set(render());
          }
          firstRender = false;
        });
      } catch (cause) {
        if (!childOwner.disposed) disposeOwner(childOwner);
        throw cause;
      }

      return () => {
        if (!childOwner.disposed) disposeOwner(childOwner);
      };
    });

    return fragment;
  };

  const renderError = (): RenderValue => {
    if (props.catch) return props.catch(error.value);
    throw error.value;
  };
  const renderChildren = (): RenderValue =>
    renderProp ? renderPropChildren() : (props.children as RenderValue | undefined) ?? null;
  const renderResolved = (): RenderValue => {
    if (hydrating) return hasError.value ? renderError() : renderChildren();

    return retainedConditionalFragment(
      () => hasError.value,
      renderError,
      renderChildren
    );
  };

  runWithOwner(owner, () => {
    enterAsyncBoundary(trackPending);

    if (props.on) {
      $renderEffectInternal(() => {
        props.on!();
        if (onInitialized) armOnChange();
        else onInitialized = true;
      });
    }

    $renderEffectInternal(() => {
      const value = props.value;
      if (isPromiseLike<T>(value)) trackValue(value);
      else if (value !== undefined) {
        clientSettled = true;
        result.value = value;
        error.value = undefined;
        hasError.value = false;
      }
    });
  });

  let fragment: DocumentFragment;
  try {
    const cursor = getHydrationCursor();
    const claimed = cursor
      ? claimHydrationRange(cursor, "vynn:async-")
      : null;

    if (claimed) {
      fragment = claimed.fragment;
      const serverReady = claimed.start.data.endsWith(":ready");
      const id = claimed.start.data
        .slice("vynn:".length)
        .replace(/:ready$/, "");

      if (serverReady) {
        // Synchronously resolved SSR boundaries already contain their content,
        // not a fallback. Remove the transport-only payload node before the
        // compiler claims the actual child subtree.
        const metadata = Array.from(claimed.fragment.childNodes).find(node =>
          node.nodeType === 1 &&
          (node as Element).localName === "template" &&
          (node as Element).hasAttribute("data-vynn-async-result")
        ) as HTMLTemplateElement | undefined;
        if (metadata) {
          const encoded = metadata.getAttribute("data-vynn-async-value");
          if (encoded !== null && !clientSettled) {
            try {
              result.value = deserializeServerFunctionValue(JSON.parse(encoded)) as T;
            } catch (cause) {
              if (renderProp) {
                throw new TypeError(
                  "[Vynn hydration] Await's resolved value requires a matching client codec.",
                  { cause }
                );
              }
            }
          } else if (
            encoded === null &&
            !clientSettled &&
            renderProp
          ) {
            throw new TypeError(
              "[Vynn hydration] Await's resolved value is not serializable. Register a shared codec."
            );
          }
          metadata.remove();
        }
        pending.value = false;
      } else {
        // The server marker proves this boundary was pending at shell time.
        // Hydrate its fallback first, even when the client has not recreated
        // the same Promise object.
        pending.value = true;
        if (clientSettled) {
          queueMicrotask(() => {
            if (isCurrent()) pending.value = false;
          });
        }
      }

      runWithOwner(owner, () =>
        retainedConditionalBlockFromAnchor(
          claimed.start,
          () => pending.value,
          () => resolveRenderable(props.fallback),
          renderResolved,
          () => {
            const hydrate = adoptingServerResult;
            adoptingServerResult = false;
            return hydrate;
          }
        )
      );

      if (!serverReady) {
        const unregister = registerAsyncBoundaryHydrator(id, patch => {
        if (clientSettled) return "ignore";

        if (patch.kind === "caught") {
          if (!parentErrorBoundary) return "display";

          // The server's Catch fallback replaces the Await child HTML. It is
          // not an Await child subtree, so activate the matching client Catch
          // rather than trying to hydrate that fallback as the original JSX.
          patch.replace();
          clientSettled = true;
          parentErrorBoundary(
            patch.hasValue
              ? patch.value
              : new Error("An Await child failed during server rendering.")
          );
          return "adopt";
        }

        const canAdopt = patch.kind === "error"
          ? patch.hasValue && props.catch !== undefined
          : patch.hasValue || !renderProp;
        if (!canAdopt) return "display";

        patch.replace();
        adoptingServerResult = true;
        if (patch.kind === "error") {
          error.value = patch.value;
          hasError.value = true;
        } else if (patch.hasValue) {
          result.value = patch.value as T;
          error.value = undefined;
          hasError.value = false;
        }
        clientSettled = true;
        pending.value = false;
        return "adopt";
        });
        getOwnerCleanups(owner).push(unregister);
      }
    } else {
      fragment = runWithOwner(owner, () =>
        retainedConditionalFragment(
          () => pending.value,
          () => resolveRenderable(props.fallback),
          renderResolved
        )
      );
    }
  } catch (cause) {
    if (!owner.disposed) disposeOwner(owner);
    throw cause;
  }

  initialComplete = true;
  if (parent) {
    getOwnerCleanups(parent).push(() => {
      disposed = true;
      if (!owner.disposed) disposeOwner(owner);
    });
  }
  return fragment;
}
