import "./reactivity/install-integrations";

export { onMount } from "./life-cycle/on-mount";
export { onDestroy } from "./life-cycle/on-destroy";

export {
  $state,
  type State,
  $effect,
  $renderEffect,
  batch,
  transaction,
  untrack,
  $computed,
  type Computed,
  type ComputedOptions,
  type Async,
  isPending,
  resolve,
  $store,
  type Store,
  type StoreValue,
} from "@vynn/reactivity";

export {
  getOwner,
  runWithOwner,
  createOwner,
  disposeOwner,
  captureOwner,
  bindOwner,
  type Owner,
} from "./life-cycle/owner";

export { createContext } from "./components/provider-context";

export { Await } from "./components/await";
export { Catch } from "./components/catch";
export { lazy } from "./components/lazy";
export { Portal } from "./components/portal";

export * from "./types/common-attributes";
export * from "./types/dom-attributes";
export * from "./types/event-handler";
export * from "./types/intrinsic-elements";
export * from "./types/jsx";
export * from "./types/props";
export * from "./types/svg-attributes";

export type { RenderMode } from "./render/render-mode";

/** Temporary diagnostic export for the package split test investigation. */
export { getOwnerContextScope as __debugGetOwnerContextScope } from "./life-cycle/owner-context-scope";
