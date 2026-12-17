import "./reactivity-runtime";

export {
  $state,
  type State,
  $computed,
  type Computed,
  type ComputedOptions,
  isPending,
  resolve,
  $store,
  type Store,
  type StoreValue,
  $effect,
  $renderEffect,
  batch,
  transaction,
  untrack,
  type Async,
} from "@vynn/reactivity/reactivity";

export {
  onMount,
  onDestroy,
  getOwner,
  runWithOwner,
  createOwner,
  disposeOwner,
  captureOwner,
  bindOwner,
  type Owner,
} from "@vynn/reactivity/lifecycle";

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

export type { RenderMode } from "@vynn/render";
