import { untrack } from "../graph";
import { isRef, type ReactiveRef } from "../ref";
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
 * Resolves a reactive expression or resource for imperative use.
 *
 * Reads are untracked. Pending reads are awaited and retried until the
 * expression or store is ready. The returned value is a one-time snapshot;
 * this does not subscribe to subsequent reactive changes.
 */
export function resolve<T>(source: () => T): Promise<Awaited<T>>;
export function resolve<T>(source: ReactiveRef<T>): Promise<Awaited<T>>;
export function resolve<T extends object>(source: T): Promise<T>;
export async function resolve(source: object | (() => unknown)): Promise<unknown> {
  const candidate: unknown = source;
  if (candidate === null || (typeof candidate !== "function" && typeof candidate !== "object")) {
    throw new TypeError("[vynn]: resolve() expects a reactive ref, store, or getter function.");
  }

  const getter: () => unknown =
    typeof source === "function"
      ? source as () => unknown
      : () => {
          // Ref detection can itself trigger a pending read on an async store.
          // Keep it inside the retry loop so that read can be awaited just like
          // the later key enumeration that synchronizes the resolved store.
          if (isRef(source)) return source.value;

          // Async stores are reactive proxies rather than refs. Enumerating
          // their keys invokes the root read hook, which suspends while the
          // async initializer is pending and synchronizes the resolved value.
          Reflect.ownKeys(source);
          return source;
        };

  while (true) {
    try {
      return await untrack(getter);
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      await waitForPending(cause.promise);
    }
  }
}
