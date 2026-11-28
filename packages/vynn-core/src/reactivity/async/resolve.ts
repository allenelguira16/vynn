import { untrack } from "../graph";
import { NotReadyError } from "./not-ready-error";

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
export async function resolve<T>(getter: () => T): Promise<Awaited<T>> {
  if (typeof getter !== "function") {
    throw new TypeError("[vynn]: resolve() requires a getter function.");
  }

  while (true) {
    try {
      return (await untrack(getter)) as Awaited<T>;
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      await waitForPending(cause.promise);
    }
  }
}
