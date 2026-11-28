import { untrack } from "../graph";
import { NotReadyError } from "./not-ready-error";
import { isRef, type ReactiveRef } from "../ref";

/**
 * Resolves a pending read, including nested pending reads raised by its Promise.
 */
async function waitForPending(promise: Promise<unknown>): Promise<void> {
  let current = promise;

  while (true) {
    try {
      await current;
      return;
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      current = cause.promise;
    }
  }
}

/**
 * Resolves a reactive expression for imperative use.
 *
 * The getter is evaluated outside the reactive tracking scope. Pending reads
 * are awaited and retried until the expression settles.
 */
export function resolve<T>(source: ReactiveRef<T>): Promise<Awaited<T>>;
export function resolve<T>(source: () => T): Promise<Awaited<T>>;
export async function resolve<T>(
  source: ReactiveRef<T> | (() => T),
): Promise<Awaited<T>> {
  if (typeof source !== "function" && !isRef(source)) {
    throw new TypeError("[vynn]: resolve() expects a reactive ref or getter function.");
  }

  const getter = typeof source === "function"
    ? source
    : () => source.value;

  while (true) {
    try {
      return (await untrack(getter)) as Awaited<T>;
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      await waitForPending(cause.promise);
    }
  }
}
