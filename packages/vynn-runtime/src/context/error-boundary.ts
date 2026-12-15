import { getOwner } from "@vynn/reactivity";
import { ERROR_BOUNDARY_DATA_SSR_KEY } from "../constants";
import { isRuntimeServer } from "../environment";
import {
  getOwnerContext,
  modifyOwnerContext,
  setOwnerContext,
  setRootOwnerContext,
} from "./owner-context";

export type ErrorBoundary = (error: Error) => void;

const ERROR_BOUNDARY = Symbol.for("vynn.error-boundary");
const ERROR_BOUNDARY_ID = Symbol.for("vynn.error-boundary-id");
const ERROR_BOUNDARY_VALUES = Symbol.for("vynn.error-boundary-values");

export function getErrorBoundary(): ErrorBoundary | undefined {
  return getOwnerContext<ErrorBoundary | undefined>(ERROR_BOUNDARY);
}

export function enterErrorBoundary(boundary: ErrorBoundary | undefined): void {
  setOwnerContext(ERROR_BOUNDARY, boundary);
}

export type ErrorBoundarySSRState =
  | { status: "children" }
  | {
      status: "fallback";
      name: string;
      message: string;
      ownerIDs?: Record<string, number>;
    };

export function initializeErrorBoundaryContext(): void {
  const owner = getOwner();

  if (!owner) {
    throw new Error("[vynn]: initializeErrorBoundaryID must be inside owner context");
  }

  setRootOwnerContext(ERROR_BOUNDARY_ID, 0);
  setRootOwnerContext(ERROR_BOUNDARY_VALUES, []);
}

export function getErrorBoundaryValues(): ErrorBoundarySSRState[] | undefined {
  return getOwnerContext<ErrorBoundarySSRState[]>(ERROR_BOUNDARY_VALUES);
}

export function getErrorBoundaryID(): number {
  let id = getOwnerContext<number>(ERROR_BOUNDARY_ID);

  if (id == null) {
    initializeErrorBoundaryContext();
    id = getOwnerContext<number>(ERROR_BOUNDARY_ID);
  }

  if (id == null) {
    throw new Error("[vynn]: Catch requires an active owner.");
  }

  modifyOwnerContext<number>(ERROR_BOUNDARY_ID, current => current + 1);

  return id;
}

export function getErrorBoundaryValue(
  errorBoundaryID: number,
): ErrorBoundarySSRState | undefined {
  if (isRuntimeServer()) return undefined;

  const target = globalThis as unknown as Record<string, unknown>;
  const values = target[ERROR_BOUNDARY_DATA_SSR_KEY] as
    | ErrorBoundarySSRState[]
    | undefined;
  if (!values) return undefined;

  try {
    return values[errorBoundaryID];
  } finally {
    delete values[errorBoundaryID];
  }
}
