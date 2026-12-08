import { untrack } from "../graph";
import { isRef, type ReactiveRef } from "../ref";
import { NotReadyError } from "./not-ready-error";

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

export function resolve<T>(source: () => T): Promise<Awaited<T>>;
export function resolve<T>(source: ReactiveRef<T>): Promise<Awaited<T>>;
export function resolve<T extends object>(source: T): Promise<T>;
export async function resolve(source: object | (() => unknown)): Promise<unknown> {
  if (source === null || (typeof source !== "function" && typeof source !== "object")) {
    throw new TypeError("[vynn/core] resolve() expects a ref, store, or getter.");
  }

  const getter = typeof source === "function"
    ? source as () => unknown
    : isRef(source)
      ? () => source.value
      : () => {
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
