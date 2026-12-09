type ReactiveValue<T> = {
  value: T;
};

declare module "*vynn-core-bench/core-runtime.js" {
  export function $state<T>(initial: T): ReactiveValue<T>;
  export function $computed<T>(getter: () => T): ReactiveValue<T>;
  export function $store<T extends object>(initial: T): T;
  export function $effect(callback: () => void | (() => void)): () => void;
  export function $renderEffect(callback: () => void | (() => void)): () => void;
  export function batch<T>(callback: () => T): T;
  export function untrack<T>(callback: () => T): T;
  export function createOwner(parent?: object | null): object;
  export function disposeOwner(owner: object): void;
  export function runWithOwner<T>(owner: object, callback: () => T): T;
  export function $insert(parent: Node, child: unknown, anchor?: Node | string | null): () => void;
  export function $for<T, K>(
    items: () => readonly T[],
    each: (item: ReactiveValue<T>, index: ReactiveValue<number>) => unknown,
    getKey: (item: T, index: number) => K,
    warnMissingKey?: boolean,
    stableRow?: boolean,
    trackIndex?: boolean
  ): unknown;
  export function $if(
    condition: () => unknown,
    consequent: () => unknown,
    alternate?: () => unknown
  ): unknown;
  export function renderToDOM(component: () => unknown, target: Element): () => void;
}
