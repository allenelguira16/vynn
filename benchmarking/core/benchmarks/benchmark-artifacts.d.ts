type ReactiveValue<T> = {
  value: T;
};

type BenchmarkOwner = {
  parent: BenchmarkOwner | null;
  disposed: boolean;
};

declare module "*vynn-core-bench/core-runtime.js" {
  export function $state<T>(initial: T): ReactiveValue<T>;
  export function $computed<T>(getter: () => T): ReactiveValue<T>;
  export function $store<T extends object>(initial: T): T;
  export function $effect(callback: () => void | (() => void)): () => void;
  export function $renderEffect(callback: () => void | (() => void)): () => void;
  export function $attr(element: Element, name: string, value: unknown | (() => unknown)): () => void;
  export function $spread(
    element: Element,
    props: Record<string, unknown> | (() => Record<string, unknown>)
  ): () => void;
  export function batch<T>(callback: () => T): T;
  export function untrack<T>(callback: () => T): T;
  export function createRoot<T>(callback: (dispose: () => void) => T): T;
  export function createOwner(parent?: BenchmarkOwner | null): BenchmarkOwner;
  export function disposeOwner(owner: BenchmarkOwner): void;
  export function runWithOwner<T>(owner: BenchmarkOwner, callback: () => T): T;
  export function registerCleanup(callback: () => void): () => void;
  export function registerOwnerMount(
    owner: BenchmarkOwner,
    callback: () => void | (() => void)
  ): void;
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

declare module "*solidjs-bench/solid-runtime.js" {
  export type Accessor<T> = () => T;
  export type Setter<T> = (value: T | ((previous: T) => T)) => T;

  export function createSignal<T>(initial: T): [Accessor<T>, Setter<T>];
  export function createMemo<T>(compute: () => T): Accessor<T>;
  export function createEffect<T>(
    compute: () => T,
    apply: (value: T, previous?: T) => void
  ): void;
  export function createRoot<T>(callback: (dispose: () => void) => T): T;
  export function flush<T>(callback: () => T): T;
  export function onCleanup(callback: () => void): void;
  export function createComponent(
    component: (props: any) => unknown,
    props: any
  ): unknown;
  export function For<T>(props: {
    each: readonly T[] | undefined | null | false;
    keyed: (item: T) => unknown;
    children: (item: Accessor<T>, index: Accessor<number>) => unknown;
  }): unknown;
  export function render(component: () => unknown, target: Element): () => void;
}
