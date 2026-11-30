import { getOwner, runWithOwner } from "../life-cycle/owner";
import { bindRuntimeContext } from "../runtime/context";
import {
  allocateAsyncResourceIDFor,
} from "../runtime/async/resource-scope";
import {
  getAsyncResourceRegistry,
  withAsyncResourceRegistry,
} from "../runtime/async/registry-bridge";
import { getAsyncResourceReadOwner } from "../runtime/async/resource-owner";
import {
  batch,
  hasDependency,
  runComputation,
  type Computation,
} from "./graph";
import { settleAsync } from "./async/resource";
import { PendingReadError } from "./async/pending-error";
import type { State } from "./state";

type StateCell<T> = {
  state: State<T>;
  fail: (error: unknown) => void;
  setPending: (promise: Promise<unknown>) => void;
  getPendingPromise: () => Promise<unknown> | undefined;
  resolve: (value: T) => void;
  setHooks: (hooks: {
    beforeRead?: () => void;
    onRead?: (value: T) => void;
  }) => void;
};

type AsyncStateRuntime = {
  version: number;
  controller?: AbortController;
  disposed: boolean;
  runner?: () => void;
};

type StateInitializer<T> = (signal: AbortSignal) => T | PromiseLike<T>;

export function attachAsyncState<T>(options: {
  input: StateInitializer<T>;
  owner: ReturnType<typeof getOwner>;
  resourceID: string | undefined;
  computation: Computation;
  cell: StateCell<T>;
  runtime: AsyncStateRuntime;
  status: { pending: boolean };
  updatePending: (notifyObservers?: boolean) => void;
  executeInitializer: (signal: AbortSignal, probe?: boolean) => T | PromiseLike<T>;
  stopIfUnobserved: () => void;
  hydrated?: boolean;
}): void {
  const {
    input,
    owner,
    resourceID,
    computation,
    cell,
    runtime,
    status,
    updatePending,
    executeInitializer,
    stopIfUnobserved,
  } = options;

  let asyncResource = true;
  let hydrationRead = Boolean(options.hydrated);
  let resourceReadOwner: ReturnType<typeof getOwner> = null;
  let resourceReadID: string | undefined;

  const setPending = (promise: Promise<unknown>) => {
    status.pending = true;
    cell.setPending(promise);
    updatePending();
  };

  const clearPending = () => {
    status.pending = false;
    updatePending();
  };

  const fail = (cause: unknown) => {
    cell.fail(cause);
    clearPending();
    stopIfUnobserved();
  };

  const isCurrent = (version: number) =>
    version === runtime.version && !runtime.disposed && !computation.disposed;

  const finishController = (controller: AbortController | undefined) => {
    if (runtime.controller === controller) runtime.controller = undefined;
  };

  const abortController = (controller: AbortController | undefined) => {
    controller?.abort();
    if (runtime.controller === controller) runtime.controller = undefined;
  };

  const registerPendingRead = (promise: Promise<unknown>) => {
    setPending(promise);
  };

  const waitFor = (promise: Promise<unknown>): void => {
    asyncResource = true;
    computation.priority = 0;
    abortController(runtime.controller);
    const current = ++runtime.version;
    setPending(promise);

    void settleAsync({
      promise,
      isCurrent: () => isCurrent(current),
      resolve: bindRuntimeContext(() => {
        runWithOwner(owner, () => runComputation(computation));
      }),
      reject: bindRuntimeContext(cause => {
        if (
          cause instanceof PendingReadError &&
          !computation.disposed &&
          hasDependency(computation, cause.source)
        ) {
          registerPendingRead(cause.promise);
          return;
        }

        runWithOwner(owner, () => batch(() => fail(cause)));
      }),
    });
  };

  const handleError = (
    cause: unknown,
    controller: AbortController | undefined,
  ): void => {
    abortController(controller);

    if (cause instanceof PendingReadError) {
      if (hasDependency(computation, cause.source)) {
        asyncResource = true;
        computation.priority = 0;
        setPending(cause.promise);
        return;
      }

      waitFor(cause.promise);
      return;
    }

    batch(() => fail(cause));
  };

  const handleResult = (
    result: T | PromiseLike<T>,
    controller: AbortController | undefined,
    current: number,
  ): void => {
    let asyncResult: boolean;
    try {
      asyncResult = !!result &&
        (typeof result === "object" || typeof result === "function") &&
        typeof (result as { then?: unknown }).then === "function";
    } catch (cause) {
      abortController(controller);
      batch(() => fail(cause));
      return;
    }

    if (!asyncResult) {
      finishController(controller);
      batch(() => {
        cell.resolve(result as T);
        clearPending();
        stopIfUnobserved();
      });
      return;
    }

    asyncResource = true;
    computation.priority = 0;
    const promise = withAsyncResourceRegistry(Promise.resolve(result as PromiseLike<T>));
    setPending(promise);

    void settleAsync({
      promise,
      isCurrent: () => isCurrent(current),
      resolve: bindRuntimeContext(value => runWithOwner(owner, () => batch(() => {
        finishController(controller);
        cell.resolve(value as T);
        clearPending();
        stopIfUnobserved();
      }))),
      reject: bindRuntimeContext(cause => {
        if (
          cause instanceof PendingReadError &&
          hasDependency(computation, cause.source)
        ) {
          finishController(controller);
          setPending(cause.promise);
          return;
        }

        runWithOwner(owner, () => batch(() => {
          finishController(controller);
          fail(cause);
        }));
      }),
    });
  };

  const start = (): void => {
    if (runtime.disposed || computation.disposed) return;

    const current = ++runtime.version;
    runtime.controller?.abort();
    const controller = input.length > 0 ? new AbortController() : undefined;
    runtime.controller = controller;

    try {
      const result = executeInitializer(controller?.signal as AbortSignal);
      handleResult(result, controller, current);
    } catch (cause) {
      handleError(cause, controller);
    }
  };

  cell.setHooks({
    beforeRead() {
      resourceReadOwner = getAsyncResourceReadOwner();
      resourceReadID = undefined;
      if (!asyncResource || !resourceReadOwner) return;

      resourceReadID = resourceID ?? allocateAsyncResourceIDFor(cell.state, resourceReadOwner);
      const registry = getAsyncResourceRegistry();

      if (
        !import.meta.env.SSR &&
        owner === null &&
        !hydrationRead &&
        resourceReadID !== undefined &&
        registry?.hasAsyncResourceValue(resourceReadID, resourceReadOwner)
      ) {
        const hydrated = registry.readAsyncResourceValue<T>(resourceReadID, resourceReadOwner);
        if (hydrated.found) {
          hydrationRead = true;
          runtime.version++;
          runtime.controller?.abort();
          runtime.controller = undefined;
          status.pending = false;
          cell.resolve(hydrated.value as T);
          updatePending();
        }
      }
    },
    onRead(value) {
      if (
        import.meta.env.SSR &&
        asyncResource &&
        resourceReadID !== undefined &&
        resourceReadOwner
      ) {
        getAsyncResourceRegistry()?.writeAsyncResourceValue(
          resourceReadID,
          value,
          resourceReadOwner,
        );
      }
    },
  });

  runtime.runner = start;

  if (runtime.disposed || computation.disposed) return;
  if (options.hydrated) stopIfUnobserved();
}
