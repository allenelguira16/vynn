import { getOwner, type Owner } from "../../life-cycle/owner";
import {
  getContext,
  runWithRuntimeContextScope,
  setContext,
} from "../context";

const ASYNC_RESOURCE_READ_OWNER = Symbol("vynn.async-resource-read-owner");

/** Resolve the Owner used to associate nested resource reads with the active render root. */
export function getAsyncResourceReadOwner(): Owner | null {
  const owner = getContext<Owner | null>(ASYNC_RESOURCE_READ_OWNER);
  return owner === undefined ? getOwner() : owner;
}

/** Preserve a render root while an owner-independent computation executes without its lifecycle Owner. */
export function withAsyncResourceReadOwner<T>(
  owner: Owner | null,
  callback: () => T,
): T {
  return runWithRuntimeContextScope(() => {
    const inherited = getContext<Owner | null>(ASYNC_RESOURCE_READ_OWNER);
    setContext(
      ASYNC_RESOURCE_READ_OWNER,
      owner ?? (inherited === undefined ? getOwner() : inherited),
    );

    return callback();
  });
}
