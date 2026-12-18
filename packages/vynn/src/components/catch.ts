import type { JSX } from "../jsx-runtime";
import type { SSR_ERROR_BOUNDARY, SSR_NODE } from "@vynn/render";

import {
  enterErrorBoundary,
  getErrorBoundary,
  getErrorBoundaryID,
  getErrorBoundaryValue,
  getErrorBoundaryValues,
} from "@vynn/render";

import {
  createOwner,
  enterOwnerIDTracker,
  getOwner,
  reserveOwnerIDReservations,
  runWithOwner,
} from "@vynn/reactivity";
import { $state, untrack } from "@vynn/reactivity";
import { $cmpnt, $if } from "@vynn/render";
import { createSSRErrorBoundary, resolveNode } from "@vynn/render";

export type CatchSSRState =
  | { status: "children" }
  | {
      status: "fallback";
      name: string;
      message: string;
      ownerIDs?: Record<string, number>;
    };

export const Catch = $cmpnt(function Catch(props: {
  fallback?: (error: Error, reset: () => void) => JSX.Element;
  children: JSX.Element;
}) {
  const currentOwner = getOwner();
  const errorBoundaryID = getErrorBoundaryID();
  const ssrData = getErrorBoundaryValue(errorBoundaryID);

  if (!currentOwner) {
    throw new Error("Catch requires an owner.");
  }

  const runtimeOwner = createOwner(currentOwner, { identity: false });

  if (import.meta.env.SSR) {
    const values = getErrorBoundaryValues();
    const parentErrorBoundary = getErrorBoundary();
    const fallbackOwner = props.fallback
      ? createOwner(currentOwner, { identity: false })
      : undefined;
    const ownerIDReservations = new Map<string, number>();
    let capturedOwnerIDs: Record<string, number> | undefined;
    let hasCapturedOwnerIDs = false;
    // oxlint-disable-next-line prefer-const
    let boundary: SSR_ERROR_BOUNDARY;

    const handleError = (error: Error): SSR_ERROR_BOUNDARY => {
      boundary.error = error;

      if (!hasCapturedOwnerIDs) {
        const reservations = Object.fromEntries(ownerIDReservations);
        capturedOwnerIDs = Object.keys(reservations).length ? reservations : undefined;
        hasCapturedOwnerIDs = true;
      }

      if (values) {
        values[errorBoundaryID] = {
          status: "fallback",
          message: error.message,
          name: error.name,
          ...(capturedOwnerIDs ? { ownerIDs: capturedOwnerIDs } : {}),
        };
      }

      return boundary;
    };

    boundary = createSSRErrorBoundary(
      errorBoundaryID,
      () =>
        runWithOwner(runtimeOwner, () => {
          const renderFallback = () =>
            resolveNode(() =>
              props.fallback?.(boundary.error!, () => undefined),
            ) as unknown as SSR_NODE[];

          if (!fallbackOwner) return renderFallback();

          return runWithOwner(fallbackOwner, () => {
            enterErrorBoundary(parentErrorBoundary);
            return renderFallback();
          });
        }),
      () =>
        runWithOwner(
          runtimeOwner,
          () => resolveNode(() => props.children) as unknown as SSR_NODE[],
        ),
      undefined,
      handleError,
    );

    if (values) values[errorBoundaryID] = { status: "children" };

    // Async boundaries created while rendering these children must retain
    // this Catch boundary so failures can be routed back to it after the
    // initial component traversal has completed.
    runWithOwner(runtimeOwner, () => {
      enterOwnerIDTracker(ownerIDReservations);
      enterErrorBoundary(handleError);

      try {
        const children = resolveNode(() => props.children) as unknown as SSR_NODE[];
        boundary.setChildren(children);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        handleError(error);
      }
    });

    return boundary as unknown as JSX.Element;
  }

  const error = $state<Error | undefined>();
  const parentErrorBoundary = getErrorBoundary();
  const handleError = (newError: Error) => {
    error.value = newError;
  };

  return runWithOwner(runtimeOwner, () => {
    enterErrorBoundary(handleError);

    if (ssrData?.status === "fallback") {
      reserveOwnerIDReservations(ssrData.ownerIDs);
      error.value = new Error(ssrData.message);
    }

    return $if(
      () => !error.value,
      () => props.children,
      () => {
        // The branch selector owns the error dependency. Tracking it again
        // inside the fallback effect could rerender the old fallback with an
        // undefined error during reset before the selector switches branches.
        const currentError = untrack(() => error.value);
        return currentError
          ? props.fallback?.(
              currentError,
              () => (error.value = undefined),
            ) ?? null
          : null;
      },
      {
        // $if owns the fallback branch effect. Route fallback failures to the
        // parent Catch by placing its boundary on that effect's Owner before
        // the fallback is evaluated. Descendants inherit it from this scope.
        onBranchOwner: (_branchOwner, active) => {
          if (!active) enterErrorBoundary(parentErrorBoundary);
        },
      },
    );
  });
});
