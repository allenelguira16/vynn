import { AsyncLocalStorage } from "node:async_hooks";
import {
  runWithOwner,
  setAsyncOwnerResolver,
  type Owner
} from "@vynn-new/reactivity";

const ownerStorage = new AsyncLocalStorage<Owner>();
setAsyncOwnerResolver(() => ownerStorage.getStore());

export function runWithAsyncOwner<T>(owner: Owner, callback: () => T): T {
  return ownerStorage.run(owner, () => runWithOwner(owner, callback));
}
