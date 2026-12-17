import "./reactivity-runtime";

export { onMount } from "./life-cycle/on-mount";
export { onDestroy } from "./life-cycle/on-destroy";

export { type State, $state } from "./reactivity/state";
export { $effect, $renderEffect, batch, transaction, untrack } from "./reactivity/effect";
export { $computed, type Computed, type ComputedOptions } from "./reactivity/computed";
export { type Async, isPending, resolve } from "./reactivity";
export { $store, type Store, type StoreValue } from "./reactivity/store";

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
