export type AsyncSettlement<T> = {
  promise: PromiseLike<T>;
  isCurrent: () => boolean;
  resolve: (value: T) => void;
  reject: (cause: unknown) => void;
};

export type AbortControllerSlot = {
  start(enabled: boolean): AbortController | undefined;
  abort(): void;
  abortRun(controller: AbortController | undefined): void;
  finish(controller: AbortController | undefined): void;
};

/**
 * Synchronous computations that do not accept an AbortSignal share this
 * no-op slot instead of allocating four closures per reactive primitive.
 */
export const NO_ABORT_CONTROLLER_SLOT: AbortControllerSlot = {
  start: () => undefined,
  abort: () => {},
  abortRun: () => {},
  finish: () => {},
};

/** Share controller ownership between one-shot state and derived computations. */
export function createAbortControllerSlot(): AbortControllerSlot {
  let active: AbortController | undefined;

  return {
    start(enabled: boolean): AbortController | undefined {
      active?.abort();
      active = enabled ? new AbortController() : undefined;
      return active;
    },
    abort(): void {
      active?.abort();
      active = undefined;
    },
    abortRun(controller: AbortController | undefined): void {
      controller?.abort();
      if (active === controller) active = undefined;
    },
    finish(controller: AbortController | undefined): void {
      if (active === controller) active = undefined;
    },
  };
}

/** Use the same stale-run guard for every async graph node. */
export function settleAsync<T>({
  promise,
  isCurrent,
  resolve,
  reject,
}: AsyncSettlement<T>): Promise<void> {
  return Promise.resolve(promise).then(
    value => {
      if (isCurrent()) resolve(value);
    },
    cause => {
      if (isCurrent()) reject(cause);
    },
  );
}
