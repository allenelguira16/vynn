import { isReactiveServer } from "../../integrations";
import { PendingReadError } from "./pending-error";
import {
  track,
  notify,
  untrack,
  node,
  type Computation,
  type Source,
} from "../graph";

export type PendingRecord = Source & {
  value: boolean;
  promise?: Promise<unknown>;
  getPromise?: () => Promise<unknown> | undefined;
  registerBoundary: boolean;
  refresh?: () => void;
};

/**
 * Computed pending metadata lives on the existing computation object. Normal
 * synchronous computeds keep their original object shape: optional fields are
 * added only when a computed actually becomes pending or is observed.
 */
export type ComputedPendingState = Computation & {
  pendingValue?: boolean;
  pendingPromise?: Promise<unknown>;
  pendingSource?: Source;
  registerBoundary?: boolean;
  refresh?: () => void;
};

type PendingAccessor = PendingRecord | ComputedPendingState;

const accessors = new WeakMap<object, PendingAccessor>();

function getPendingAccessor(value: object): PendingAccessor | undefined {
  const computation = value as Computation & { computedValue?: unknown };
  if (
    typeof computation.callback === "function" &&
    "computedValue" in computation
  ) {
    return value as ComputedPendingState;
  }

  return accessors.get(value);
}

function isComputedPendingState(
  accessor: PendingAccessor,
): accessor is ComputedPendingState {
  return typeof (accessor as Computation).callback === "function";
}

function createPendingRecord(
  value: object,
  initialValue: boolean,
  promise: Promise<unknown> | undefined,
  registerBoundary: boolean,
  refresh?: () => void,
  getPromise?: () => Promise<unknown> | undefined,
): PendingRecord {
  const record: PendingRecord = {
    value: initialValue,
    promise,
    getPromise,
    registerBoundary,
    refresh,
  };
  accessors.set(value, record);
  return record;
}

/**
 * Registers the pending state for an ordinary state/resource primitive.
 * This compatibility path accepts accessors; computed values use the
 * allocation-light metadata stored on their existing computation object.
 */
export function registerPending(
  value: object,
  accessor: () => boolean,
  getPromise?: () => Promise<unknown> | undefined,
  registerBoundary = true,
  refresh?: () => void,
): (notifyObservers?: boolean) => void {
  const record = createPendingRecord(
    value,
    accessor(),
    undefined,
    registerBoundary,
    refresh,
    getPromise,
  );

  return (notifyObservers = true) => {
    updatePendingRecord(
      record,
      accessor(),
      getPromise?.(),
      notifyObservers,
    );
  };
}

/**
 * Registers computed pending metadata without allocating a second record.
 * The pending notification Source is created lazily by the first observer.
 */
export function registerComputedPending(
  value: object,
  computation: Computation,
  initialValue: boolean,
  promise: Promise<unknown> | undefined,
  registerBoundary = true,
  refresh?: () => void,
): ComputedPendingState {
  const state = computation as ComputedPendingState;

  // Keep the common synchronous case on the original Computation shape.
  if (initialValue) state.pendingValue = true;
  if (promise) state.pendingPromise = promise;
  if (!registerBoundary) state.registerBoundary = false;
  if (refresh) state.refresh = refresh;

  // Production computed refs are their computation object, so their shape
  // identifies the pending state without a self-reference property. Retain a
  // WeakMap fallback for callers that expose a separate value object.
  if (value !== computation || !("computedValue" in computation)) {
    accessors.set(value, state);
  }
  return state;
}

function getComputedPendingSource(state: ComputedPendingState): Source {
  return state.pendingSource ??= node();
}

/**
 * Updates pending metadata without allocating accessor closures. Promise
 * changes are stored even when the boolean state stays the same.
 */
export function updatePendingRecord(
  record: PendingRecord | ComputedPendingState,
  value: boolean,
  promise: Promise<unknown> | undefined,
  notifyObservers = true,
): void {
  if (isComputedPendingState(record)) {
    const previousValue = record.pendingValue === true;
    if (previousValue === value && record.pendingPromise === promise) return;

    record.pendingValue = value;
    record.pendingPromise = promise;
    if (previousValue !== value && notifyObservers && record.pendingSource) {
      notify(record.pendingSource);
    }
    return;
  }

  if (record.value === value && record.promise === promise) return;

  const changed = record.value !== value;
  record.value = value;
  record.promise = promise;
  if (changed && notifyObservers) notify(record);
}

export function getPendingPromise(value: object): Promise<unknown> | undefined {
  const record = getPendingAccessor(value);
  if (!record) return undefined;

  if (isComputedPendingState(record)) return record.pendingPromise;
  return record.getPromise
    ? record.getPromise()
    : record.promise;
}

export function isPendingInternal(value: object): boolean {
  const record = getPendingAccessor(value);
  if (!record) return false;

  if (isComputedPendingState(record)) {
    track(getComputedPendingSource(record));
    return record.pendingValue === true;
  }

  track(record);
  return record.value;
}

export function isPending(value: object): boolean {
  const record = getPendingAccessor(value);
  if (!record) return false;

  if (isComputedPendingState(record)) {
    // Ownerless resources can become readable only when first consumed.
    if (record.refresh) untrack(record.refresh);

    const source = getComputedPendingSource(record);
    track(source);

    if (isReactiveServer() && record.pendingValue === true && record.pendingPromise) {
      throw new PendingReadError(
        record.pendingPromise,
        source,
        record.registerBoundary !== false,
      );
    }

    return record.pendingValue === true;
  }

  // Hydration data may only become available when an ownerless resource is
  // first consumed. Refresh before tracking/returning its cached pending state.
  if (record.refresh) untrack(record.refresh);

  track(record);

  if (isReactiveServer() && record.value) {
    const promise = record.getPromise
      ? record.getPromise()
      : record.promise;
    if (promise) throw new PendingReadError(promise, record, record.registerBoundary);
  }

  return record.value;
}
