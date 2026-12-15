export {
  batch,
  transaction,
  untrack,
  type Computation,
  type ExecutionContext,
  type Source,
} from "./reactivity/graph";

export {
  bindOwner,
  captureOwner,
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
  type OwnerCleanup,
} from "./life-cycle/owner";

export {
  REF,
  WRITABLE_REF,
  isRef,
  isWritableRef,
  markRef,
  type ReactiveRef,
  type WritableReactiveRef,
} from "./reactivity/ref";

export {
  createAbortControllerSlot,
  NO_ABORT_CONTROLLER_SLOT,
  settleAsync,
  type AbortControllerSlot,
  type AsyncSettlement,
} from "./reactivity/async/resource";

export {
  isReactiveGenerator,
  runReactiveGenerator,
  type ReactiveGenerator,
  type ReactiveGeneratorRun,
} from "./reactivity/async/generator";

export { NotReadyError } from "./reactivity/async/not-ready-error";

export { $state, type State } from "./reactivity/state";
export {
  $computed,
  type Computed,
  type ComputedOptions,
  isPending,
} from "./reactivity/computed";
export { $effect, $renderEffect } from "./reactivity/effect";
export { $store, type Store, type StoreValue } from "./reactivity/store";
export { resolve } from "./reactivity/async/resolve";

import type { State as StateValue } from "./reactivity/state";
export type Async<T> = StateValue<T>;

/** Internal framework bridge used by the Vynn runtime package. */
export { installReactiveIntegrations } from "./integrations";
