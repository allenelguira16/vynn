import {
  assertNotInComputedGetter,
  batch,
  completeReactiveTransaction,
  isPromiseLike,
  isTracking,
  untrack,
} from "./graph";
import { runWithOwner } from "../life-cycle/owner";
import { getRuntimeContext, runWithRuntimeContext } from "../runtime/context";
import {
  closeActionContext,
  commitActionContext,
  createActionContext,
  createActionContextSnapshot,
  getActiveActionContext,
  restoreActionContext,
  withActionContext,
} from "./async/action-context";

type ActionGenerator<Yield, Result> =
  | Generator<Yield, Result, unknown>
  | AsyncGenerator<Yield, Result, unknown>;

type ActionStep<Yield, Result> =
  IteratorResult<Yield, Result> | PromiseLike<IteratorResult<Yield, Result>>;

/**
 * Wrap a generator as an atomic mutation workflow.
 *
 * Writes made in each synchronous generator step are staged. Yield Promises to
 * suspend and resume the same transaction. Async generators are supported too:
 * code after an internal await runs outside the transaction until the generator
 * yields and the next step is entered.
 */
export function action<Args extends unknown[], Yield, Result>(
  createGenerator: (...args: Args) => ActionGenerator<Yield, Result>,
): (...args: Args) => Promise<Awaited<Result>> {
  if (typeof createGenerator !== "function") {
    throw new TypeError("[vynn]: action() requires a generator function.");
  }

  return (...args: Args): Promise<Awaited<Result>> => {
    assertNotInComputedGetter("action");
    if (isTracking()) {
      throw new Error(
        "[vynn]: action() cannot be invoked inside a reactive computation. Invoke it from an event handler or an imperative scope.",
      );
    }
    const runtimeContext = getRuntimeContext();
    const parent = getActiveActionContext();
    if (parent?.pendingNestedActions) {
      return Promise.reject(new Error(
        "[vynn]: Nested actions must run sequentially; wait for the active nested action before starting another.",
      ));
    }
    const context = parent ?? createActionContext();
    const savepoint = parent ? createActionContextSnapshot(context) : undefined;
    if (parent) context.pendingNestedActions++;

    let nestedSettled = false;
    const settleNestedAction = (): void => {
      if (!parent || nestedSettled) return;
      nestedSettled = true;
      context.pendingNestedActions--;
    };

    let iterator: ActionGenerator<Yield, Result>;
    try {
      iterator = runWithRuntimeContext(runtimeContext, () =>
        runWithOwner(null, () => createGenerator(...args)),
      );
      const iteratorProtocol = iterator as {
        [Symbol.iterator]?: unknown;
        [Symbol.asyncIterator]?: unknown;
      };
      if (
        iterator === null ||
        typeof iterator !== "object" ||
        typeof iterator.next !== "function" ||
        (
          typeof iteratorProtocol[Symbol.iterator] !== "function" &&
          typeof iteratorProtocol[Symbol.asyncIterator] !== "function"
        )
      ) {
        throw new TypeError("[vynn]: action() must return a synchronous or asynchronous generator.");
      }
    } catch (cause) {
      if (savepoint) {
        restoreActionContext(context, savepoint);
      } else {
        withActionContext(context, () => closeActionContext(context, false));
        completeReactiveTransaction(context.transaction);
      }
      settleNestedAction();
      return Promise.reject(cause);
    }

    return new Promise<Awaited<Result>>((resolve, reject) => {
      let settled = false;

      const close = (): void => {
        try {
          const result = runWithRuntimeContext(runtimeContext, () =>
            withActionContext(context, () =>
              runWithOwner(null, () => untrack(() => iterator.return?.(undefined as never))),
            ),
          );
          if (isPromiseLike(result)) {
            void Promise.resolve(result).catch(() => {});
          }
        } catch {
          // Cleanup must not replace the action's original failure.
        }
      };

      const fail = (cause: unknown): void => {
        if (settled) return;
        settled = true;
        close();
        if (savepoint) {
          restoreActionContext(context, savepoint);
        } else {
          withActionContext(context, () => batch(() => closeActionContext(context, false)));
          completeReactiveTransaction(context.transaction);
        }
        settleNestedAction();
        reject(cause);
      };

      const finish = (value: Result): void => {
        if (settled) return;
        settled = true;
        try {
          if (!parent && context.pendingNestedActions > 0) {
            withActionContext(context, () => batch(() => closeActionContext(context, false)));
            completeReactiveTransaction(context.transaction);
            reject(new Error(
              "[vynn]: Nested actions must be yielded or awaited before the parent action completes.",
            ));
            return;
          }

          runWithRuntimeContext(runtimeContext, () => {
            if (!parent) {
              withActionContext(context, () => batch(() => {
                commitActionContext(context);
                closeActionContext(context, true);
              }));
            }
          });
          if (!parent) completeReactiveTransaction(context.transaction);
          settleNestedAction();
          resolve(value as Awaited<Result>);
        } catch (cause) {
          if (savepoint) {
            restoreActionContext(context, savepoint);
          } else {
            withActionContext(context, () => batch(() => closeActionContext(context, false)));
            completeReactiveTransaction(context.transaction);
          }
          settleNestedAction();
          reject(cause);
        }
      };

      const run = (result: IteratorResult<Yield, Result>): void => {
        if (settled) return;
        try {
          if (!result || typeof result !== "object") {
            fail(new TypeError("[vynn]: An action generator returned an invalid iterator result."));
            return;
          }

          if (result.done) {
            let returnedPromise: boolean;
            try {
              returnedPromise = isPromiseLike(result.value);
            } catch (cause) {
              fail(cause);
              return;
            }

            if (returnedPromise) {
              void Promise.resolve(result.value).then(
                value => finish(value as Result),
                cause => fail(cause),
              ).catch(fail);
            } else {
              finish(result.value);
            }
            return;
          }

          void Promise.resolve(result.value).then(
            value => step(value),
            cause => step(cause, true),
          ).catch(fail);
        } catch (cause) {
          fail(cause);
        }
      };

      const step = (input?: unknown, throwing = false): void => {
        if (settled) return;

        let result: ActionStep<Yield, Result>;
        try {
          result = runWithRuntimeContext(runtimeContext, () =>
            withActionContext(context, () =>
              runWithOwner(null, () =>
                untrack(() =>
                  throwing
                    ? iterator.throw!(input)
                    : iterator.next(input),
                ),
              ),
            ),
          );
        } catch (cause) {
          fail(cause);
          return;
        }

        let asynchronous: boolean;
        try {
          asynchronous = isPromiseLike(result);
        } catch (cause) {
          fail(cause);
          return;
        }

        if (asynchronous) {
          void Promise.resolve(result).then(
            next => runWithRuntimeContext(runtimeContext, () => run(next)),
            cause => fail(cause),
          ).catch(fail);
        } else {
          run(result as IteratorResult<Yield, Result>);
        }
      };

      step();
    });
  };
}
