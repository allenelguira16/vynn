declare module "*vynn-runtime-bench/runtime.js" {
  export function $computed<T>(getter: () => T): { readonly value: T };
  export function $renderEffect(callback: () => void): () => void;
  export function $state<T>(initial: T): { value: T };
  export function $store<T extends object>(initial: T): T;
  export function createOwner(parent: object | null): object;
  export function disposeOwner(owner: object): void;
  export function runWithOwner<T>(owner: object, callback: () => T): T;
  export function claimHydrationElement(): Element | null;
  export function claimHydrationText(): Text | null;
  export function withHydration<T>(callback: () => T, root: Element): T;
}
