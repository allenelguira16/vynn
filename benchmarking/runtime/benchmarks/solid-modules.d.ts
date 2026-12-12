declare module "solid-js" {
  export function createStore<T extends object>(
    initial: T,
  ): [T, (recipe: (draft: T) => void) => void];

  export function createComponent<P>(
    component: (props: P) => unknown,
    props: P,
  ): unknown;

  export function createSignal<T>(
    initial: T,
  ): [() => T, (next: T) => void];

  export function createMemo<T>(compute: () => T): () => T;

  export function createRenderEffect<T>(
    compute: () => T,
    effect: (value: T) => void,
  ): void;

  export function For<T>(props: {
    readonly each: readonly T[];
    children: (item: T, index: () => number) => Node;
  }): unknown;

  export function flush(): void;
  export function flush<T>(callback: () => T): T;
}

declare module "@solidjs/web" {
  export function template(markup: string): () => Element;
  export function insert(parent: Node, value: unknown): void;
  export function render(code: () => Node, host: Element): () => void;
}
